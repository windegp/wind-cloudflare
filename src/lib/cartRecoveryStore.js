// تخزين لقطات السلة المتروكة على السيرفر فقط (خدمة حساب جوجل، مش قابلة للكتابة
// من المتصفح). التوكن مفتاح عشوائي غير قابل للتخمين، واللقطة هي تسعير موقّع
// من السيرفر نفسه وقت التخلي، فمفيش أي ثقة في بيانات جاية من المتصفح.

import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";
import {
  CART_RECOVERY_COLLECTION,
  CART_RECOVERY_ORDER_COLLECTION,
  RECOVERY_WINDOW_MS,
  isValidRecoveryToken,
  sanitizeRecoveryContact,
} from "@/lib/cartRecovery";

function generateToken() {
  return crypto.randomUUID();
}

// رقم المحاولة في الشيك آوت المؤجّل يبدأ بـ`WIND-D-` (checkoutAttemptBrowser)،
// وهذا المسار ينشئ مستند الطلب بنفس الرقم بـ`create: true` ويرفض أي مستند
// موجود تحته (CHECKOUT_CONFLICT). فمسودة السلة المؤجّلة تُكتب تحت رقم مشتق
// `WIND-A-` ولا تلمس رقم المحاولة إطلاقًا.
const DURABLE_ATTEMPT_PREFIX = "WIND-D-";
const ABANDONED_DRAFT_PREFIX = "WIND-A-";

/**
 * رقم مستند مسودة السلة المتروكة.
 * الواجهة القديمة: نفس رقم الطلب (استراتيجية المستند الواحد كما كانت).
 * الشيك آوت المؤجّل: رقم مشتق، فلا يُقيّد المحاولة ولا يُفسد إنشاء الطلب.
 */
export function abandonedDraftId(orderId) {
  const id = String(orderId || "");
  if (!id.startsWith(DURABLE_ATTEMPT_PREFIX)) return id;
  const draftId = ABANDONED_DRAFT_PREFIX + id.slice(DURABLE_ATTEMPT_PREFIX.length);
  return draftId !== id && /^[A-Za-z0-9_.@+-]+$/.test(draftId) ? draftId : id;
}

/** «YYYY-MM-DD HH:MM:SS» بتوقيت القاهرة — نفس صيغة `"Created at"` على الطلبات. */
function cairoTimestamp(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

/**
 * مسودة السلة المتروكة في `Orders` — نفس الحقول التي يقرأها جدول الأدمن
 * وتكتبها الواجهة القديمة (`checkout/page.js`)، وبلا رقم طلب: المسودة ليست طلبًا.
 *
 * التسعير كله من الاقتباس الموقّع الذي حسبه السيرفر، وبيانات التواصل من
 * المتصفح بعد التعقيم — للتعبئة فقط.
 */
export function buildAbandonedDraft({ orderId, quote, contact, createdAt }) {
  const first = String(contact?.firstName || "").trim();
  const last = String(contact?.lastName || "").trim();
  const address = String(contact?.address || "").trim();
  const landmark = String(contact?.landmark || "").trim();
  return {
    Name: orderId,
    "Billing Name": `${first} ${last}`.trim() || "عميل محتمل",
    Email: String(contact?.email || "").trim().toLowerCase(),
    Phone: String(contact?.phone || "").trim(),
    "Alternate Phone": String(contact?.altPhone || "").trim(),
    "Shipping Address1": landmark ? `${address} - ${landmark}` : address,
    "Shipping City": String(contact?.city || "").trim(),
    "Shipping Province": String(contact?.governorate || "").trim(),
    "Shipping Zip": String(contact?.postalCode || "").trim(),
    Subtotal: Number(quote?.subtotal) || 0,
    Shipping: Number(quote?.shipping) || 0,
    Total: Number(quote?.total) || 0,
    Currency: "EGP",
    "Financial Status": "abandoned",
    "Created at": createdAt,
    data_source: "WIND_Web",
    lineItems: Array.isArray(quote?.lineItems) ? quote.lineItems : [],
  };
}

// يحفظ (أو يحدّث) لقطة السلة لنفس رقم الطلب ويرجّع التوكن الثابت ليها.
// كل حفظ بيحدّث اللقطة والتوقيت، فشباك الـ ٧٢ ساعة يبدأ من آخر نشاط للعميل.
export async function saveCartRecovery({
  orderId, quote, contact, now = () => new Date(), store = serverOrderStore,
}) {
  const existing = await store.get(CART_RECOVERY_ORDER_COLLECTION, orderId);
  const existingToken = existing?.data?.token;
  const hasValidToken = isValidRecoveryToken(existingToken);
  const token = hasValidToken ? existingToken.trim() : generateToken();
  const nowDate = now();
  const timestamp = nowDate.toISOString();

  // commit يرفض أي كتابة بدون precondition: create لمستند جديد أو version
  // لمستند موجود (ORDER_PRECONDITION_REQUIRED).
  const existingRecovery = hasValidToken
    ? await store.get(CART_RECOVERY_COLLECTION, token)
    : null;

  // مسودة السلة المتروكة في Orders — قراءة واحدة إضافية، والكتابة محروسة:
  // مستند صار طلبًا حقيقيًا لا يُلمس، ومسودة موجودة تُحدَّث بالتوكن وحده.
  const draftId = abandonedDraftId(orderId);
  let existingDraft = null;
  try {
    existingDraft = await store.get("Orders", draftId);
  } catch (_) {
    existingDraft = null;
  }
  const draftIsRealOrder = Boolean(existingDraft)
    && String(existingDraft.data?.["Financial Status"] || "").toLowerCase() !== "abandoned";
  const draftWrite = draftIsRealOrder
    ? null
    : existingDraft
      ? { collection: "Orders", id: draftId, version: existingDraft.version, merge: true, data: { recoveryToken: token } }
      : {
        collection: "Orders",
        id: draftId,
        create: true,
        data: {
          ...buildAbandonedDraft({
            orderId: draftId, quote, contact: sanitizeRecoveryContact(contact), createdAt: cairoTimestamp(nowDate),
          }),
          ...(draftId !== orderId ? { attemptOrderId: orderId } : {}),
          recoveryToken: token,
        },
      };

  const recoveryWrites = [
    {
      collection: CART_RECOVERY_ORDER_COLLECTION,
      id: orderId,
      data: { token, updatedAt: timestamp },
      ...(existing ? { version: existing.version } : { create: true }),
    },
    {
      collection: CART_RECOVERY_COLLECTION,
      id: token,
      data: {
        orderId,
        quote,
        // بيانات تواصل كتبها العميل بنفسه للتعبئة فقط (غير موثوقة للتسعير).
        contact: sanitizeRecoveryContact(contact),
        anchor: timestamp,
        updatedAt: timestamp,
      },
      ...(existingRecovery ? { version: existingRecovery.version } : { create: true }),
    },
  ];

  try {
    await store.commit(draftWrite ? [...recoveryWrites, draftWrite] : recoveryWrites);
  } catch (error) {
    // سباق: المستند صار طلبًا حقيقيًا بين القراءة والكتابة (ALREADY_EXISTS أو
    // تعارض نسخة). اللقطة وحدها تُحفظ، فلا يضيع لينك الاسترجاع ولا يُمس الطلب.
    const conflict = error instanceof OrderStoreError
      && (error.code === "ORDER_WRITE_CONFLICT" || error.code === "ORDER_PRECONDITION_REQUIRED");
    if (!draftWrite || !conflict) throw error;
    await store.commit(recoveryWrites);
  }

  return token;
}

/**
 * تعليم مسودة السلة المؤجّلة `converted` بعد نجاح الطلب.
 *
 * خطوة تجميلية منفصلة عن مسار الدفع: تُنادى بعد نجاح حفظ الطلب، وفشلها لا
 * يفشل الطلب ولا يرجعه. تعمل فقط على المسودة المشتقة (`WIND-A-…`)؛ مسودة
 * الواجهة القديمة هي مستند الطلب نفسه ولا تُلمس.
 */
export async function markAbandonedDraftConverted({ orderId, store = serverOrderStore, now = () => new Date() } = {}) {
  const draftId = abandonedDraftId(orderId);
  if (!draftId || draftId === orderId) return false;
  const draft = await store.get("Orders", draftId);
  if (!draft) return false;
  const status = String(draft.data?.["Financial Status"] || "").toLowerCase();
  if (status !== "abandoned") return false;
  await store.commit([{
    collection: "Orders",
    id: draftId,
    version: draft.version,
    merge: true,
    data: { "Financial Status": "converted", convertedAt: now().toISOString() },
  }]);
  return true;
}

/** نسخة لا ترمي: فشل التعليم يُسجَّل ولا يمسّ الطلب. */
export async function markAbandonedDraftConvertedQuietly(options = {}) {
  try {
    return await markAbandonedDraftConverted(options);
  } catch (error) {
    console.error(JSON.stringify({
      event: "abandoned_draft_convert_failed",
      code: error instanceof OrderStoreError ? error.code : "UNEXPECTED",
    }));
    return false;
  }
}

// يقرأ اللقطة بالتوكن. يرجّع null لو التوكن مشكوك أو اللقطة ناقصة.
export async function getCartRecovery(token) {
  if (!isValidRecoveryToken(token)) return null;
  const record = await serverOrderStore.get(CART_RECOVERY_COLLECTION, token.trim());
  const quote = record?.data?.quote;
  if (!quote || !Number.isFinite(Number(quote.total))) return null;
  const anchorMs = Date.parse(record.data.anchor || record.data.updatedAt || "");
  if (!Number.isFinite(anchorMs)) return null;
  return {
    orderId: typeof record.data.orderId === "string" ? record.data.orderId : "",
    quote,
    contact: sanitizeRecoveryContact(record.data.contact),
    anchorMs,
    expiresAtMs: anchorMs + RECOVERY_WINDOW_MS,
  };
}
