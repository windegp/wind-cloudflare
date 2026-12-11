// ============================================
// 💬 Admin WhatsApp replies — /api/admin/whatsapp/replies
// ============================================
//
// Read path for the webhook receiver, and the delete path for the
// redesigned /admin/whatsapp page. Staff who may view orders
// (orders.view) can list conversations; deleting needs orders.edit,
// so the view-only role cannot erase customer replies.
//
//   GET  -> the 50 most recent conversations, newest first. A
//           conversation is one order-confirmation exchange: a reply
//           that arrived (`whatsappReplies`), or a confirmation sent
//           via the Cloud API with no reply yet (`whatsappStatuses`).
//           Each conversation carries the customer name and the order
//           (matched by phone — most recent order for that phone; the
//           sender does not record wamid → order, so the match is
//           best-effort) plus the delivery state of the sent message,
//           plus any replies sent from the admin page (`whatsappSent`,
//           attached by conversation id as `sentReplies`).
//           No client code reads the collections directly.
//           The response also carries canDelete and canReply (the
//           caller's orders.edit capability), so the page can hide
//           every delete affordance and the reply box for roles that
//           may not use them.
//   DELETE { ids: [...], contextIds?: [...], statusIds?: [...] } ->
//           ids may be EMPTY when contextIds or statusIds are given: a
//           conversation with no customer reply ("waiting") has no
//           whatsappReplies doc, so its status doc ids are the only
//           records to remove. A fully empty request is still a 400.
//           The response carries `threads` (the thread ids — normalised
//           phones — whose records were removed, because the page is
//           keyed by phone, not by document id) and `deletedDocs`
//           (every document id actually deleted), so the page can drop
//           the rows from both the open and the archived list.
//           deletes the given conversations: the reply doc, the status
//           doc of the same id, the status doc of the answered message
//           (contextId), and the status doc the reply was linked to
//           (statusId — a free-text reply has no contextId, so this is
//           the only way to remove its delivery record and keep the
//           conversation from returning as a "waiting" card), plus
//           every whatsappSent doc whose conversationId is any of the
//           deleted ids, statusIds or contextIds (a reply sent from a
//           waiting card is stored under that card's status id).
//           Deleting the answered-message status too is what keeps a
//           deleted reply from reappearing as a "waiting" card. Ids,
//           contextIds and statusIds are each capped at 50; unknown ids
//           are ignored (404-tolerant). Every successful delete is
//           logged with the acting uid (console.error, so it survives
//           the production removeConsole).
//
// If the statuses list or the orders lookup fails, GET still answers
// with the replies (unenriched) instead of failing the whole page —
// the enrichment is enhancement, the replies are the core.

import { NextResponse } from "next/server";
import {
  firestoreAdminDelete,
  firestoreAdminGet,
  firestoreAdminList,
  firestoreAdminListAll,
  parseFirestoreDoc,
} from "@/lib/firestoreAdmin";
import { validDocId } from "@/lib/docId";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { hasAnyPermission } from "@/lib/rbac";
import {
  CONVERSATION_LIMIT,
  buildThreads,
  normalizePhoneForMatch,
  splitThreads,
} from "@/lib/whatsappReplies";

export const dynamic = "force-dynamic";

const REPLIES_COLLECTION = "whatsappReplies";
const STATUSES_COLLECTION = "whatsappStatuses";
const SENT_COLLECTION = "whatsappSent";
const READS_COLLECTION = "whatsappReads";
const ORDERS_LIMIT = 100;
const DELETE_LIMIT = 50;

// صلاحية الحذف: نفس الصلاحية التي يتحقق منها DELETE. GET يرجّعها
// للصفحة حتى تخفي أدوات الحذف عمّن لا يملكها (دور "مشاهدة فقط" مثلًا)
// بدل ما يشوف زرًا يردّ 403.
const DELETE_PERMISSION = "orders.edit";

// صلاحية الرد: نفس شرط POST /api/admin/whatsapp/reply. ثابت منفصل
// عمدًا حتى لا تتحرك خانة الرد لو تغيّرت صلاحية الحذف يومًا.
const REPLY_PERMISSION = "orders.edit";

function authError(auth) {
  return NextResponse.json(
    { ok: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

function logEvent(code, extra = {}) {
  console.error(
    JSON.stringify({ event: "whatsapp_webhook", code, ...extra }),
  );
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) return authError(auth);

  let replyDocs;
  try {
    replyDocs = await firestoreAdminList(REPLIES_COLLECTION);
  } catch (error) {
    logEvent("REPLIES_LIST_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
    return NextResponse.json(
      { ok: false, error: "replies_unavailable" },
      { status: 503 },
    );
  }

  // حالات التسليم (لربط كل رد بالرسالة التي يجيب عنها) — فشلها لا
  // يوقف الصفحة، بل يترك المحادثات بلا حالة تسليم.
  let statusDocs = [];
  try {
    statusDocs = await firestoreAdminList(STATUSES_COLLECTION);
  } catch (error) {
    logEvent("STATUSES_LIST_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
  }

  // الردود المرسلة من الأدمن (لإظهارها كفقاعات صادرة في الخيط) —
  // فشلها لا يوقف الصفحة، بل يترك المحادثات بلا ردود مرسلة.
  let sentDocs = [];
  try {
    const sentList = await firestoreAdminListAll(SENT_COLLECTION);
    sentDocs = sentList.documents;
    if (sentList.truncated) {
      logEvent("SENT_LIST_TRUNCATED", { read: sentDocs.length });
    }
  } catch (error) {
    logEvent("SENT_LIST_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
  }

  // أحدث 100 طلب، لربط كل محادثة باسم العميل وطلبه عن طريق الهاتف.
  // بلا فلترة وبلا فهرس مركّب: ترتيب بحقل واحد فقط. فشلها لا يوقف
  // الصفحة، بل يترك المحادثات بلا اسم وبلا طلب.
  let orders = [];
  try {
    const rows = await serverOrderStore.query("Orders", {
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: ORDERS_LIMIT,
    });
    orders = (Array.isArray(rows) ? rows : []).map((row) => ({
      ...(row?.data || {}),
      _docId: row?.id || null,
    }));
  } catch (error) {
    logEvent("ORDERS_LOOKUP_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
  }

  // آخر قراءة لكل رقم — تحدد عدّاد الرسائل غير المقروءة. فشلها لا
  // يوقف الصفحة، بل يجعل كل الردود الواردة غير مقروءة.
  let readDocs = [];
  try {
    const readList = await firestoreAdminListAll(READS_COLLECTION);
    readDocs = readList.documents;
  } catch (error) {
    logEvent("READS_LIST_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
  }

  const allThreads = buildThreads({
    replies: replyDocs.map((doc) => parseFirestoreDoc(doc)).filter(Boolean),
    statuses: statusDocs.map((doc) => parseFirestoreDoc(doc)).filter(Boolean),
    orders,
    sent: sentDocs.map((doc) => parseFirestoreDoc(doc)).filter(Boolean),
    reads: readDocs.map((doc) => parseFirestoreDoc(doc)).filter(Boolean),
  });
  const { threads, archived } = splitThreads(allThreads, {
    limit: CONVERSATION_LIMIT,
  });

  return NextResponse.json({
    ok: true,
    threads,
    archived,
    canDelete: hasAnyPermission(auth.role, DELETE_PERMISSION),
    canReply: hasAnyPermission(auth.role, REPLY_PERMISSION),
  });
}

export async function DELETE(request) {
  // الحذف نهائي وبلا تراجع: صلاحية تعديل الطلبات، لا صلاحية العرض،
  // حتى لا يقدر دور "مشاهدة فقط" على مسح ردود العملاء.
  const auth = await verifyAdminPermission(request, DELETE_PERMISSION);
  if (!auth.ok) return authError(auth);

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const ids = Array.isArray(body?.ids)
    ? body.ids
    : typeof body?.id === "string"
      ? [body.id]
      : [];
  const contextIds = Array.isArray(body?.contextIds) ? body.contextIds : [];
  const statusIds = Array.isArray(body?.statusIds) ? body.statusIds : [];

  // محادثة "في انتظار الرد" ملهاش رد، فسجلاتها في contextIds و
  // statusIds بس. عشان كده ids ممكن تكون فاضية لو فيه سجلات تانية،
  // والطلب الفاضي تمامًا هو اللي بيترفض.
  if (
    (!ids.length && !contextIds.length && !statusIds.length) ||
    ids.length > DELETE_LIMIT ||
    contextIds.length > DELETE_LIMIT ||
    statusIds.length > DELETE_LIMIT ||
    !ids.every(validDocId) ||
    !contextIds.every(validDocId) ||
    !statusIds.every(validDocId)
  ) {
    return NextResponse.json(
      { ok: false, error: "invalid_ids" },
      { status: 400 },
    );
  }

  const failed = [];
  // معرّفات المحادثات اللي اتشالت فعلًا (رقم الهاتف بعد التطبيع) —
  // الصفحة مفهرسة بالرقم مش بمعرّف المستند، فبترجّع لها عشان تشيل
  // الصفوف من القائمة والمؤرشف مع بعض.
  const removedThreads = new Set();
  const deletedDocs = new Set();
  const rememberThread = async (collection, id) => {
    try {
      const doc = parseFirestoreDoc(await firestoreAdminGet(collection, id));
      const phone = normalizePhoneForMatch(doc?.from || doc?.to || "");
      if (phone) removedThreads.add(phone);
    } catch (error) {
      logEvent("DELETE_THREAD_LOOKUP_FAILED", {
        collection,
        id,
        error: error && error.message ? error.message : String(error),
      });
    }
  };
  // سجل الحذف: من حذف (uid) وماذا حُذف بالضبط. console.error لأن
  // removeConsole في البرودكشن بيشيل console.log.
  const logDeleted = (collection, id) => {
    deletedDocs.add(id);
    logEvent("REPLIES_DELETED", { uid: auth.uid || null, collection, id });
  };
  for (const id of ids) {
    await rememberThread(REPLIES_COLLECTION, id);
    try {
      await firestoreAdminDelete(REPLIES_COLLECTION, id);
      logDeleted(REPLIES_COLLECTION, id);
    } catch (error) {
      failed.push(id);
      logEvent("REPLY_DELETE_FAILED", {
        id,
        error: error && error.message ? error.message : String(error),
      });
    }
    try {
      await firestoreAdminDelete(STATUSES_COLLECTION, id);
      logDeleted(STATUSES_COLLECTION, id);
    } catch (error) {
      failed.push(id);
      logEvent("STATUS_DELETE_FAILED", {
        id,
        error: error && error.message ? error.message : String(error),
      });
    }
  }
  for (const contextId of new Set(contextIds)) {
    await rememberThread(STATUSES_COLLECTION, contextId);
    try {
      await firestoreAdminDelete(STATUSES_COLLECTION, contextId);
      logDeleted(STATUSES_COLLECTION, contextId);
    } catch (error) {
      failed.push(contextId);
      logEvent("STATUS_DELETE_FAILED", {
        id: contextId,
        error: error && error.message ? error.message : String(error),
      });
    }
  }
  // سجلات التسليم المرتبطة بردود نصية حرة (بلا contextId). نتجنب حذف
  // نفس المستند مرتين لو تكرر مع ids أو contextIds.
  const handledStatusIds = new Set([...ids, ...contextIds]);
  for (const statusId of new Set(statusIds)) {
    if (handledStatusIds.has(statusId)) continue;
    await rememberThread(STATUSES_COLLECTION, statusId);
    try {
      await firestoreAdminDelete(STATUSES_COLLECTION, statusId);
      logDeleted(STATUSES_COLLECTION, statusId);
    } catch (error) {
      failed.push(statusId);
      logEvent("STATUS_DELETE_FAILED", {
        id: statusId,
        error: error && error.message ? error.message : String(error),
      });
    }
  }

  // الردود المرسلة من الأدمن المرتبطة بالمحادثات المحذوفة
  // (whatsappSent): بلا المحادثة لا تُعرض أبدًا، لكن يجب ألا تتراكم
  // أيتامًا. فشل قراءة القائمة يُسجَّل فقط ولا يُفشل الحذف، لأن
  // السجلات غير ظاهرة بعد حذف المحادثة.
  let sentDocs = [];
  try {
    const sentList = await firestoreAdminListAll(SENT_COLLECTION);
    sentDocs = sentList.documents;
    if (sentList.truncated) {
      logEvent("SENT_LIST_TRUNCATED", { read: sentDocs.length });
    }
  } catch (error) {
    logEvent("SENT_LIST_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
  }
  // الردود المرسلة من بطاقة انتظار بتتخزن بمعرّف سجل التسليم (statusId)
  // مش بمعرّف الرد، فلازم نحذفها كمان وإلا تفضل أيتامًا.
  const deletedIds = new Set([...ids, ...statusIds, ...contextIds]);
  for (const doc of sentDocs) {
    const sent = parseFirestoreDoc(doc);
    if (!sent || !deletedIds.has(sent.conversationId)) continue;
    try {
      await firestoreAdminDelete(SENT_COLLECTION, sent._id);
      logDeleted(SENT_COLLECTION, sent._id);
    } catch (error) {
      failed.push(sent._id);
      logEvent("SENT_DELETE_FAILED", {
        id: sent._id,
        error: error && error.message ? error.message : String(error),
      });
    }
  }

  if (failed.length) {
    return NextResponse.json(
      { ok: false, error: "delete_failed", failed: [...new Set(failed)] },
      { status: 503 },
    );
  }

  return NextResponse.json({
    ok: true,
    deleted: ids,
    threads: [...removedThreads],
    deletedDocs: [...deletedDocs],
  });
}
