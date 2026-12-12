// ============================================
// 💬 WhatsApp webhook receiver — GET + POST /api/whatsapp/webhook
// ============================================
//
// Meta WhatsApp Cloud API calls this route:
//   GET  — webhook verification handshake. Meta sends hub.mode=subscribe,
//          hub.verify_token and hub.challenge; we answer the challenge
//          as plain text only when the token matches the
//          WHATSAPP_VERIFY_TOKEN Cloudflare secret (fail closed when the
//          secret is missing).
//   POST — inbound events: customer button taps (Confirm/Cancel on the
//          order-confirmation template) and free-form messages. Each one
//          is stored as a document in the `whatsappReplies` collection
//          (doc id = the message wamid) via the Service Account, which
//          bypasses Firestore Security Rules. Delivery statuses are
//          stored in the `whatsappStatuses` collection (doc id = the
//          message wamid; sent → delivered → read merge into the latest
//          state). Nothing is console-log-only in production:
//          next.config strips console.log in production builds, so a log
//          line is not a record.
//
// Security: POST is authenticated. Meta signs every webhook POST with
// X-Hub-Signature-256 (HMAC-SHA256 of the RAW body, keyed by the Meta
// App Secret). The route reads the raw body first, verifies the
// signature against the WHATSAPP_APP_SECRET Cloudflare secret, and
// answers 401 — storing nothing — on a missing/invalid signature or a
// missing secret. Without this, anyone who knows the URL could forge
// replies (even fake "confirmations") into Firestore. The signature is
// checked over the raw bytes, so the body is read with request.text()
// and parsed only after verification.
//
// Always answers 200 to a verified POST, even when a write fails (the
// failure is logged via console.error, which survives removeConsole) —
// a 5xx would make Meta retry the same event.
//
// Auto behaviours (Islam 2026-12-10, see docs/whatsapp-webhook.md):
// after a stored Confirm/Cancel reply the route sends the approved
// auto-reply text back (one per order+intent), and a Cancel also
// auto-cancels the linked order when it is still unprepared and
// unsubmitted. Any auto failure is logged and the route still
// answers 200 — a send error must never cause a Meta retry loop.
//
// Setup (owner step, after merge): add both secrets on the windeg
// Worker (Cloudflare dashboard → Workers & Pages → windeg → Settings →
// Variables, or `wrangler secret put <NAME>`):
//   WHATSAPP_VERIFY_TOKEN — the verify-token value already in Islam's
//     hands; without it GET verification answers 403.
//   WHATSAPP_APP_SECRET — the Meta App Secret (App Dashboard → Settings
//     → Basic → App Secret); Islam adds it himself, it is never sent in
//     chat and never stored in the repo. Without it POST answers 401.
//   WHATSAPP_ACCESS_TOKEN — the permanent system-user token (already
//     added by Islam 2026-12-10); without it the auto-reply is skipped
//     and logged, never a 5xx.

import { NextResponse } from "next/server";
import {
  firestoreAdminGet,
  firestoreAdminSet,
  parseFirestoreDoc,
} from "@/lib/firestoreAdmin";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import { normalizePhoneForMatch } from "@/lib/whatsappReplies";
import {
  STAFF_FOLLOWUP_TEXT,
  WHATSAPP_CONFIRMATIONS_COLLECTION,
  buildAutoReplyText,
  detectAutoReplyLanguage,
  claimWhatsappAutoReply,
  displayOrderNumber,
  releaseWhatsappAutoReply,
  sendWhatsAppText,
  whatsAppAddress,
} from "@/lib/whatsappSend";
import {
  extractWhatsappEvents,
  toWhatsappReplyRecord,
  toWhatsappStatusRecord,
  verifyWhatsappSignature,
} from "@/lib/whatsappWebhook";

export const dynamic = "force-dynamic";

const COLLECTION = "whatsappReplies";
const STATUS_COLLECTION = "whatsappStatuses";
const SENT_COLLECTION = "whatsappSent";
// Most recent orders considered for the phone fallback (same bound
// the admin replies page uses).
const ORDER_MATCH_LIMIT = 100;

function logEvent(code, extra = {}) {
  console.log(JSON.stringify({ event: "whatsapp_webhook", code, ...extra }));
}

function logError(code, extra = {}) {
  // console.error survives the production removeConsole (only "error"
  // is excluded from stripping); failures must stay visible.
  console.error(JSON.stringify({ event: "whatsapp_webhook", code, ...extra }));
}

export async function GET(request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (mode === "subscribe" && challenge && verifyToken && token === verifyToken) {
    return new Response(challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request) {
  // Read the RAW body first: the HMAC is computed over the exact bytes
  // Meta sent, and request.json() would lose them.
  let rawBody = null;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ ok: true });
  }

  // Authenticate the sender before parsing or storing anything.
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const signature = request.headers.get("x-hub-signature-256");
  if (
    !appSecret ||
    !(await verifyWhatsappSignature(rawBody, signature, appSecret))
  ) {
    return NextResponse.json(
      { ok: false, error: "invalid_signature" },
      { status: 401 },
    );
  }

  let body = null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    logError("INVALID_JSON");
  }

  if (body) {
    const { messages, statuses } = extractWhatsappEvents(body);

    for (const message of messages) {
      let record = null;
      try {
        record = toWhatsappReplyRecord(message);
        // Fall back to a synthetic id when Meta sends no message id.
        const docId =
          record.id ||
          `no-id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await firestoreAdminSet(COLLECTION, docId, record);
        logEvent("REPLY_STORED", {
          id: record.id,
          from: record.from,
          type: record.type,
          button: record.buttonText,
          intent: record.intent,
          context: record.contextId,
        });
      } catch (error) {
        // Still 200 below: Meta must not retry-loop on a storage failure.
        logError("STORE_FAILED", {
          id: (message && message.id) || null,
          error: error && error.message ? error.message : String(error),
        });
        record = null;
      }
      // Auto-reply runs only for a stored reply, and never breaks
      // the 200 below.
      if (record) {
        try {
          await handleAutoReply(record);
        } catch (error) {
          logError("AUTO_REPLY_FAILED", {
            id: record.id || null,
            error: error && error.message ? error.message : String(error),
          });
        }
      }
    }

    for (const status of statuses) {
      try {
        const record = toWhatsappStatusRecord(status);
        const docId =
          record.id ||
          `no-id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await firestoreAdminSet(STATUS_COLLECTION, docId, record);
      } catch (error) {
        logError("STATUS_STORE_FAILED", {
          id: (status && status.id) || null,
          error: error && error.message ? error.message : String(error),
        });
      }
    }
  }

  return NextResponse.json({ ok: true });
}

// ---- Auto-reply / auto-cancel (Islam 2026-12-10) ----
//
// Runs after a Confirm/Cancel reply is stored. Never throws and
// never changes the 200 above: every failure is logged and the reply
// stays visible for staff to answer by hand.
//
// Order resolution, in order:
//   1. the reply's contextId (the wamid of the template it answers)
//      -> the wamid -> order record the auto-send wrote at send time;
//   2. the sender's phone -> the most recent order for that phone
//      (same match as the admin page). No record and no phone match
//      means NO auto-reply — never guess an order number.

// Resolve { orderId, orderNumber } for a stored reply, or null.
async function resolveAutoReplyOrder(record) {
  const contextId =
    record && typeof record.contextId === "string" ? record.contextId : null;
  if (contextId) {
    try {
      const raw = await firestoreAdminGet(
        WHATSAPP_CONFIRMATIONS_COLLECTION,
        contextId,
      );
      const link = raw ? parseFirestoreDoc(raw) : null;
      if (link && link.orderId) {
        // الرقم يُقرأ من السجل زي ما اتكتب وقت الإرسال (رقم العرض).
        // سجل قديم بلا رقم = نرسل النص بدون رقم، مش بمعرّف مستند.
        return {
          orderId: String(link.orderId),
          orderNumber:
            typeof link.orderNumber === "string" && link.orderNumber.trim()
              ? link.orderNumber.trim()
              : null,
        };
      }
    } catch (error) {
      logError("AUTO_REPLY_LINK_LOOKUP_FAILED", {
        contextId,
        error: error && error.message ? error.message : String(error),
      });
    }
  }

  const senderKey = normalizePhoneForMatch(record?.from || "");
  if (!senderKey) return null;
  try {
    const rows = await serverOrderStore.query("Orders", {
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: ORDER_MATCH_LIMIT,
    });
    for (const row of Array.isArray(rows) ? rows : []) {
      const data = row?.data || {};
      for (const rawPhone of [data.Phone, data["Shipping Phone"]]) {
        if (normalizePhoneForMatch(rawPhone) === senderKey) {
          return {
            orderId: String(row.id),
            // رقم العرض من مستند الأوردر نفسه (مثال #1003 للمستورد)،
            // ومش معرّف المستند.
            orderNumber: displayOrderNumber({ ...data, orderId: row.id }),
          };
        }
      }
    }
  } catch (error) {
    logError("AUTO_REPLY_ORDER_MATCH_FAILED", {
      error: error && error.message ? error.message : String(error),
    });
  }
  return null;
}

// Cancel the order when the admin edit route would allow it:
// WIND_Web only, still unfulfilled ("لم يتم التجهيز"), and never
// when a shipper already has it (Magex or Bosta markers). The write
// uses the same server-side commit (with the version precondition,
// so a concurrent edit wins instead of being clobbered). Returns
// true only when the status actually became "cancelled".
// أوردر مدفوع ما يتلغيش أوتوماتيك أبدًا: الفلوس اتاخدت، والإلغاء
// والاسترداد مسؤولية الموظف. الإلغاء الأوتوماتيك للغير مدفوع بس
// (كاش عند الاستلام، أو إنستاباي لسه متأكدش). أي حالة دفع غير واضحة
// بتُعامل كمدفوعة.
function isUnpaidOrder(order) {
  const method = String(order?.["Payment Method"] || "").toLowerCase();
  const fin = String(order?.["Financial Status"] || "").toLowerCase();
  if (fin !== "pending") return false;
  return method === "cod" || method === "instapay";
}

// حالة الأوردر دلوقتي بقراءة جديدة من المتجر، مش نسخة قديمة: لما
// الإلغاء الأوتوماتيك ما ينفعش، بنحتاج نعرف لو الأوردر ملغي بالفعل
// (محاولة سابقة لغته وإرسال واتساب فشل، والمحاولة دي بتعيد).
async function isOrderAlreadyCancelled(orderId) {
  try {
    const record = await serverOrderStore.get("Orders", orderId);
    return (
      normalizeFulfillment(record?.data?.["Fulfillment Status"]) ===
      "cancelled"
    );
  } catch (error) {
    logError("AUTO_REPLY_ORDER_RECHECK_FAILED", {
      orderId,
      error: error && error.message ? error.message : String(error),
    });
    return false;
  }
}

async function tryAutoCancelOrder(orderId, order, version) {
  if (!order || order.data_source !== "WIND_Web") return false;
  // طلبات التجربة لا تُلغى أوتوماتيك أبدًا.
  if (order.isTest === true) return false;
  if (!isUnpaidOrder(order)) return false;
  // مستند الطلب من الشيك آوت ما بيكتبش "Fulfillment Status" خالص، فالحقل
  // غايب مش "unfulfilled". الغياب معناه غير مجهّز — نفس الافتراض اللي في
  // قايمة الأدمن (matchesStatusFilter) وفي بوابة تعديل الطلب.
  const fulfillment =
    normalizeFulfillment(order["Fulfillment Status"]) || "unfulfilled";
  if (fulfillment !== "unfulfilled") {
    return false;
  }
  if (
    order.magexSubmittedAt ||
    order.magexShipmentId ||
    order.bostaTrackingNumber ||
    order.bostaDeliveryId
  ) {
    return false;
  }
  try {
    await serverOrderStore.commit([
      {
        collection: "Orders",
        id: orderId,
        data: { "Fulfillment Status": "cancelled" },
        version,
        merge: true,
      },
    ]);
    return true;
  } catch (error) {
    logError("AUTO_CANCEL_FAILED", {
      orderId,
      error: error && error.message ? error.message : String(error),
    });
    return false;
  }
}

async function handleAutoReply(record) {
  const intent = record?.intent;
  if (intent !== "confirm" && intent !== "cancel") return;

  const senderKey = normalizePhoneForMatch(record?.from || "");
  if (!senderKey) return;
  // رقم الاختبار بياخد الرد الأوتوماتيك عمدًا (رسائل WIND-TEST) حتى
  // نقدر نشوف السلوك على الهاتف. الإلغاء الأوتوماتيك بس هو اللي
  // بيتعطّل في التجارب.
  const link = await resolveAutoReplyOrder(record);
  if (!link) {
    logEvent("AUTO_REPLY_NO_ORDER", { id: record.id || null, intent });
    return;
  }

  let orderRecord = null;
  try {
    orderRecord = await serverOrderStore.get("Orders", link.orderId);
  } catch (error) {
    logError("AUTO_REPLY_ORDER_LOAD_FAILED", {
      orderId: link.orderId,
      error: error && error.message ? error.message : String(error),
    });
    return;
  }
  const order = orderRecord?.data || null;
  if (!order) {
    logEvent("AUTO_REPLY_NO_ORDER", { id: record.id || null, intent });
    return;
  }
  // One auto-reply per (order, intent). الحجز بيتم قبل نداء Meta، مش
  // بعده: لو نفس الضغطة وصلت مرتين في نفس الوقت، التوصيل التاني
  // بيلاقي العلامة ويرجع من غير إرسال. ولو الإرسال فشل أو اتخطّى،
  // الحجز بيتحرر فإعادة المحاولة تشتغل عادي.
  if (!(await claimWhatsappAutoReply(link.orderId, intent))) {
    logEvent("AUTO_REPLY_ALREADY_SENT", {
      id: record.id || null,
      orderId: link.orderId,
      intent,
    });
    return;
  }

  let replied = false;
  try {
    const language = detectAutoReplyLanguage({
      buttonId: record.buttonId,
      text: record.text,
    });
    const to = whatsAppAddress(record.from);
    if (!to) return;

    let text;
    let cancelled = false;
    if (intent === "cancel") {
      // Decide the text AFTER the cancel attempt: only a really
      // cancelled order gets the cancelled text.
      cancelled = await tryAutoCancelOrder(
        link.orderId,
        order,
        orderRecord.version,
      );
      // محاولة سابقة لغت الأوردر وإرسال Meta فشل، فالمحاولة دي بتلاقيه
      // ملغي أصلًا: العميل ياخد نص الإلغاء برقمه، مش نص المتابعة.
      if (!cancelled) {
        cancelled = await isOrderAlreadyCancelled(link.orderId);
      }
      text = cancelled
        ? buildAutoReplyText({
            intent,
            language,
            orderNumber: link.orderNumber,
          })
        : STAFF_FOLLOWUP_TEXT[language];
    } else {
      text = buildAutoReplyText({
        intent,
        language,
        orderNumber: link.orderNumber,
      });
    }
    if (!text) return;

    const sent = await sendWhatsAppText({ to, body: text });
    if (!sent.ok) {
      logError("AUTO_REPLY_SEND_FAILED", {
        id: record.id || null,
        orderId: link.orderId,
        intent,
        metaCode: sent.metaCode ?? null,
        error: sent.error || null,
      });
      return;
    }

    // اتبعت فعلًا: من هنا الحجز بيفضل مكانه، فمفيش إرسال تاني.
    replied = true;

    // Store the auto-reply like a manual reply so the thread shows it
    // as an outgoing bubble (conversationId = the inbound reply wamid).
    // A store failure must not present a sent message as failed.
    try {
      await firestoreAdminSet(SENT_COLLECTION, sent.wamid, {
        id: sent.wamid,
        to,
        text,
        sentAt: new Date().toISOString(),
        sentBy: "auto",
        conversationId: record.id || null,
      });
    } catch (error) {
      logError("AUTO_REPLY_STORE_FAILED", {
        id: record.id || null,
        orderId: link.orderId,
        wamid: sent.wamid,
        error: error && error.message ? error.message : String(error),
      });
    }

    logEvent("AUTO_REPLY_SENT", {
      id: record.id || null,
      orderId: link.orderId,
      intent,
      wamid: sent.wamid,
      cancelled,
    });
  } finally {
    if (!replied) {
      await releaseWhatsappAutoReply(link.orderId, intent);
    }
  }
}
