import { getGoogleAccessToken } from "./googleServiceAccount";

// 🔥 الـ Client SDK العادي (firebase/firestore/lite) بيتقيّد بقواعد
// الأمان (Security Rules) زي أي مستخدم عادي — وقواعدنا بتمنع الكتابة في
// كولكشن زي adminTokens غير لمستخدم مسجل دخول بـ UID الأدمن.
//
// السيرفر (API routes) مش عنده مستخدم مسجل دخول أصلاً، فمحتاج طريقة
// "Admin" حقيقية بتتخطى القواعد دي بالكامل — وده اللي REST API بتاع
// Firestore بيوفره لما نستخدم access token من Service Account.
//
// ⚠️ القراءة بالـ Client SDK كانت شغالة بفضل قاعدة "allow read: if true"
// العامة. بعد إغلاق القراءة العامة، أي قراءة سيرفر لكولكشن مقفل (زي
// adminTokens) لازم تمر من هنا بصلاحيات الـ Service Account.

const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";

function toFirestoreFields(obj) {
  const fields = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string") fields[key] = { stringValue: value };
    else if (typeof value === "number") {
      fields[key] = Number.isInteger(value)
        ? { integerValue: String(value) }
        : { doubleValue: value };
    } else if (typeof value === "boolean") fields[key] = { booleanValue: value };
    else if (value === null || value === undefined) fields[key] = { nullValue: null };
    else fields[key] = { stringValue: String(value) };
  }
  return fields;
}

function docUrl(projectId, collectionPath, docId) {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${collectionPath}/${encodeURIComponent(docId)}`;
}

// اسم المستند داخل جسم الطلب (commit) أو في updateMask يُؤخذ حرفيًا:
// ترميز "@" أو "#" أو "+" كان سيستهدف مستندًا آخر غير المقصود.
function literalDocumentName(projectId, collectionPath, docId) {
  const id = String(docId ?? "");
  if (!id || id.includes("/")) throw new Error("Invalid Firestore document id");
  return `projects/${projectId}/databases/(default)/documents/${collectionPath}/${id}`;
}

// مسار الحقل في updateMask: أي حقل ليس معرّفًا بسيطًا (فيه مسافة أو نقطة أو
// شرطة) يُحاط بـ backticks، وإلا رفضه Firestore.
function quoteFieldPath(key) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)
    ? key
    : '`' + key.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`';
}

// إنشاء/تحديث مستند (نفس سلوك setDoc(..., {merge: true}))
export async function firestoreAdminSet(collectionPath, docId, data) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  // الحقل ذو المسافة يُرسل بعلامات backticks داخل query string
  // (encodeURIComponent يحوّلها إلى %60 و%20، وFirestore يفكّها قبل قراءة المسار).
  const fieldMask = Object.keys(data)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(quoteFieldPath(k))}`)
    .join("&");

  const res = await fetch(`${docUrl(projectId, collectionPath, docId)}?${fieldMask}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields: toFirestoreFields(data) }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Firestore admin write failed (${res.status}): ${errBody}`);
  }

  return res.json();
}

// كتابة مشروطة (compare-and-swap): تنجح فقط لو المستند لم يتغيّر منذ
// قراءته (نفس updateTime اللي رجع مع القراءة). تُستخدم لاستهلاك جلسة
// اللعبة مرة واحدة: طلبان متوازيان بنفس الجلسة ما ينجح منهم غير واحد،
// والتاني يرجع { ok: false, reason: "conflict" } بدل ما يكتب فوقه.
export async function firestoreAdminSetIfUnchanged(collectionPath, docId, data, updateTime) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");
  if (!updateTime) throw new Error("firestoreAdminSetIfUnchanged requires updateTime");

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  const name = literalDocumentName(projectId, collectionPath, docId);

  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:commit`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name, fields: toFirestoreFields(data) },
            updateMask: { fieldPaths: Object.keys(data).map(quoteFieldPath) },
            currentDocument: { updateTime },
          },
        ],
      }),
    },
  );

  if (res.ok) {
    const body = await res.json().catch(() => ({}));
    return { ok: true, updateTime: body?.writeResults?.[0]?.updateTime || null };
  }

  const errBody = await res.text().catch(() => "");
  // FAILED_PRECONDITION = المستند اتغيّر أو اتشال بعد ما قرأناه.
  if (res.status === 400 && /FAILED_PRECONDITION/.test(errBody)) {
    return { ok: false, reason: "conflict" };
  }
  throw new Error(`Firestore admin conditional write failed (${res.status}): ${errBody}`);
}

// حذف مستند
export async function firestoreAdminDelete(collectionPath, docId) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);

  const res = await fetch(docUrl(projectId, collectionPath, docId), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  // 404 يعني المستند أصلاً مش موجود — مش خطأ بالنسبالنا هنا
  if (!res.ok && res.status !== 404) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Firestore admin delete failed (${res.status}): ${errBody}`);
  }
}

// قراءة مستند بصلاحيات Admin (تتخطى القواعد). بترجع null لو المستند مش موجود.
export async function firestoreAdminGet(collectionPath, docId) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  const res = await fetch(docUrl(projectId, collectionPath, docId), {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Firestore admin read failed (${res.status}): ${errBody}`);
  }
  return res.json();
}

// قراءة كل مستندات كولكشن بصلاحيات Admin (تتخطى القواعد).
// بترجع مصفوفة مستندات بصيغة REST الخام ({ name, fields, ... }).
export async function firestoreAdminList(collectionPath) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${collectionPath}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Firestore admin list failed (${res.status}): ${errBody}`);
  }
  const body = await res.json();
  return body.documents || [];
}

// قراءة كولكشن كامل مع تتبّع nextPageToken. firestoreAdminList بيقرأ
// صفحة واحدة فقط (300 مستند) وبيسيب الباقي في صمت، فالمستندات القديمة
// بتختفي من الشاشة بعد أول 300. هنا بنكمل الصفحات لحد maxPages، وبيرجع
// { documents, truncated } — truncated يعني فيه صفحات لسه مقروءة،
// فالمتصل يسجّلها بدل ما يفتكر إن اللي معاه هو الكل.
export async function firestoreAdminListAll(
  collectionPath,
  { maxPages = 10 } = {},
) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  const documents = [];
  let pageToken = null;
  let pages = 0;

  do {
    const params = new URLSearchParams({ pageSize: "300" });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${collectionPath}?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(
        `Firestore admin list failed (${res.status}): ${errBody}`,
      );
    }
    const body = await res.json();
    documents.push(...(body.documents || []));
    pageToken = body.nextPageToken || null;
    pages += 1;
  } while (pageToken && pages < maxPages);

  return { documents, truncated: Boolean(pageToken) };
}

// تحويل مستند Firestore بصيغة REST الخام إلى كائن عادي.
// { name, fields: { role: { stringValue }, active: { booleanValue } } }
// -> { role: "...", active: true }. معرّف المستند يُستخرج من name.
export function parseFirestoreDoc(restDoc) {
  if (!restDoc || typeof restDoc !== "object") return null;
  const fields = restDoc.fields || {};
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value == null || typeof value !== "object") continue;
    if (typeof value.stringValue === "string") out[key] = value.stringValue;
    else if (typeof value.booleanValue === "boolean") out[key] = value.booleanValue;
    else if (typeof value.integerValue === "string") out[key] = Number(value.integerValue);
    else if (typeof value.doubleValue === "number") out[key] = value.doubleValue;
    else if (value.nullValue !== undefined) out[key] = null;
  }
  if (typeof restDoc.name === "string") {
    const parts = restDoc.name.split("/");
    out._id = parts[parts.length - 1];
  }
  return out;
}

// كتابة دفعية بصلاحيات Admin في طلب واحد (atomic): تحديث جزئي، حذف،
// أو زيادة ذرّية على حقل رقمي. تُستخدم من مسارات الأدمن التي كانت تكتب
// من المتصفح (حالة الطلب/الدفع، حذف طلبات مع العدّادات، حذف عملاء).
//   { collection, id, data, merge? }                  → تحديث (merge افتراضيًا)
//   { collection, id, delete: true, version? }        → حذف (بشرط updateTime لو version موجود)
//   { collection, id, transform: [{fieldPath, increment}] } → زيادة/نقصان ذرّي
//
// شرط النسخة مدعوم على الحذف فقط: حذف مستند لازم يكون مبنيًا على قراءة
// حديثة له، ولو المستند اتغيّر بعد القراءة Firestore يرفض العملية كلها
// (FAILED_PRECONDITION/409). التحديثات باقية كما هي بلا شرط (تغييرها
// كان هيغيّر سلوك مسارات قائمة).
export async function firestoreAdminCommit(writes) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");
  if (!Array.isArray(writes) || !writes.length || writes.length > 500) {
    throw new Error("firestoreAdminCommit requires 1..500 writes");
  }

  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  // نفس القاعدتين المشتركتين أعلاه: اسم مستند حرفي، ومسار حقل مقتبس عند الحاجة.
  const documentName = (collectionPath, docId) => literalDocumentName(projectId, collectionPath, docId);
  const fieldPath = quoteFieldPath;

  // شرط النسخة موجود في الدفعة؟ لو أيوه، فـFAILED_PRECONDITION جاي منه
  // (التحديثات والـtransforms هنا بلا شروط، فمفيش مصدر تاني للخطأ ده).
  const hasVersionedDelete = writes.some((write) => write.delete && write.version);

  const body = {
    writes: writes.map((write) => {
      const name = documentName(write.collection, write.id);
      if (write.delete) {
        // شرط مسبق على نسخة المستند المقروءة: الحذف ما ينفّذش على مستند
        // اتغيّر بعد القراءة (updateTime من REST get).
        return write.version
          ? { delete: name, currentDocument: { updateTime: write.version } }
          : { delete: name };
      }
      if (write.transform) {
        return {
          transform: {
            document: name,
            fieldTransforms: write.transform.map((t) => ({
              fieldPath: t.fieldPath,
              increment: Number.isInteger(t.increment)
                ? { integerValue: String(t.increment) }
                : { doubleValue: t.increment },
            })),
          },
        };
      }
      const update = { update: { name, fields: toFirestoreFields(write.data) } };
      if (write.merge !== false) update.updateMask = { fieldPaths: Object.keys(write.data).map(fieldPath) };
      return update;
    }),
  };

  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:commit`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    // فشل شرط النسخة على الحذف: Firestore بيكتب في جسم الرد
    // `error.status: "FAILED_PRECONDITION"` (HTTP غالبًا 400). بنحوّله لخطأ
    // بكود ORDER_WRITE_CONFLICT زي باقي المخازن، عشان المسار يرد 409 بدل 503.
    //
    // الشرط ضيّق بقصد: لازم (١) الدفعة فيها حذف بشرط نسخة، و(٢) جسم الرد
    // نفسه يقول FAILED_PRECONDITION. كود HTTP لوحده (409/412) أو ABORTED
    // مش دليل — ممكن يكونوا حاجة تانية خالص، وساعتها الخطأ يفضل عام زي
    // قبل كده. وبكده مفيش أي مسار كتابة تاني بيتأثر.
    let errorStatus = "";
    let parsedBody = false;
    try {
      errorStatus = String(JSON.parse(errBody)?.error?.status || "");
      parsedBody = true;
    } catch {
      // جسم مش JSON: البحث في النص هو الوسيلة الوحيدة
    }
    // البحث في النص مسموح فقط لما الجسم مش JSON. جسم JSON صحيح بحالة فاضية
    // ما بيتصنّفش من جديد لمجرد إن كلمة FAILED_PRECONDITION ظهرت في رسالته.
    const preconditionFailed = hasVersionedDelete && (
      parsedBody
        ? errorStatus === "FAILED_PRECONDITION"
        : /FAILED_PRECONDITION/.test(errBody)
    );
    if (preconditionFailed) {
      const conflict = new Error("ORDER_WRITE_CONFLICT");
      conflict.code = "ORDER_WRITE_CONFLICT";
      conflict.status = 409;
      throw conflict;
    }
    throw new Error(`Firestore admin commit failed (${res.status}): ${errBody}`);
  }

  return res.json().catch(() => ({}));
}
