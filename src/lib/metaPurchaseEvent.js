// ============================================
// 📣 META PURCHASE — حدث شراء للطلبات اليدوية
// ============================================
//
// الطلبات اللي بتتعمل من لوحة التحكم (عملاء الرسائل) مالهاش متصفح،
// فحدث Purchase بتاعها بيتبعت من السيرفر مباشرة للـConversions API.
//
// - event_id ثابت `Purchase-<orderId>`: نفس الـid اللي المتصفح بيستخدمه
//   في التشيك آوت، فلو الحدث اتبعت تاني Meta بتدمجه بدل ما تحسبه مرتين.
// - action_source = "chat" لأن الطلب جاي من محادثة، مش من الموقع.
// - مفيش fbp/fbc (مفيش متصفح)، فالمطابقة بتعتمد على الإيميل والتليفون
//   المشفّرين + الاسم والمدينة والمحافظة.
// - الفشل هنا ما بيفشّلش الطلب أبدًا: الطلب بيتم أولًا، والحدث محاولة
//   إضافية، وأي خطأ بيترجع في الرد كتحذير.

import { normalizePhoneForMetaHash, normalizePlaceForMetaHash, normalizePostalCodeForMetaHash } from "@/lib/metaEventData";
import { META_GRAPH_API_VERSION } from "@/lib/metaGraphApi";
import { getCatalogId } from "@/lib/catalogId";

// نفس البكسل المستخدم في src/app/api/fb-track/route.js.
export const META_PIXEL_ID = "880930164288645";
export const MANUAL_ORDER_META_ACTION_SOURCE = "chat";

async function sha256(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return undefined;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : 0;
}

// بيبني جسم الحدث من سجل الطلب المحفوظ (نفس شكل الـOrders projection).
export async function buildManualOrderPurchasePayload(order, { now = () => Date.now() } = {}) {
  const orderId = String(order?.orderId || order?.Name || "").trim();
  if (!orderId) throw new Error("manual_order_purchase_requires_order_id");
  const customer = order.customer || {};
  const financials = order.financials || {};
  const lineItems = Array.isArray(financials.lineItems) ? financials.lineItems : [];

  const [em, ph, fn, ln, ct, st, zp] = await Promise.all([
    sha256(customer.email),
    sha256(normalizePhoneForMetaHash(customer.phone)),
    sha256(customer.firstName),
    sha256(customer.lastName),
    sha256(normalizePlaceForMetaHash(customer.city)),
    sha256(normalizePlaceForMetaHash(customer.governorate)),
    sha256(normalizePostalCodeForMetaHash(customer.postalCode)),
  ]);

  const userData = {};
  if (em) userData.em = em;
  if (ph) userData.ph = ph;
  if (fn) userData.fn = fn;
  if (ln) userData.ln = ln;
  if (ct) userData.ct = ct;
  if (st) userData.st = st;
  if (zp) userData.zp = zp;
  userData.country = await sha256("eg");

  const contents = lineItems.slice(0, 100).flatMap((line) => {
    const id = String(line?.productId || line?.id || line?.handle || "").trim();
    const quantity = Number(line?.qty ?? line?.quantity);
    if (!id || !Number.isFinite(quantity) || quantity <= 0) return [];
    const item = { id, quantity };
    const price = Number(line?.price);
    if (Number.isFinite(price) && price >= 0) item.item_price = price;
    return [item];
  });

  const customData = {
    currency: String(financials.currency || "EGP").toUpperCase(),
    value: toAmount(financials.total),
    order_id: orderId,
    content_type: "product",
  };
  if (contents.length) {
    customData.contents = contents;
    customData.content_ids = contents.map((item) => item.id);
    customData.num_items = contents.reduce((sum, item) => sum + item.quantity, 0);
  }

  return {
    data: [
      {
        event_name: "Purchase",
        event_id: `Purchase-${orderId}`,
        event_time: Math.floor(now() / 1000),
        action_source: MANUAL_ORDER_META_ACTION_SOURCE,
        user_data: userData,
        custom_data: customData,
      },
    ],
  };
}

// بيرسل الحدث. بيرجع نتيجة مختصرة بدل ما يرمي، عشان الطلب ما يتأثرش.
export async function sendManualOrderPurchase(order, {
  fetchImpl = fetch,
  token = process.env.FB_CONVERSIONS_TOKEN,
  now = () => Date.now(),
} = {}) {
  let payload;
  try {
    payload = await buildManualOrderPurchasePayload(order, { now });
  } catch (error) {
    return { sent: false, skipped: true, reason: "invalid_order", error: error?.message };
  }
  return postPurchasePayload(payload, { fetchImpl, token });
}

// ── مسار الموقع: نفس الحدث اللي المتصفح بيبعته، بنفس الـ event_id ─────────
//
// المصدر هو محاولة الشراء المخزّنة (WindCheckoutAttempts) وقت ما تكون
// status = confirmed (COD/إنستاباي) أو paid (بطاقة). القيمة والعملة
// والمحتوى كلهم من المستند، مش من جسم أي طلب.
//
// _fbp/_fbc بيتحفظوا على المحاولة **قبل** التحويل لكاشير، لأن الويب هوك
// ممكن يكون أول من يأكد الدفع ومعهاش كوكيز متصفح.

export const SITE_PURCHASE_SOURCE_URL = "https://windeg.com/checkout";

// وقت الشراء المحفوظ: paidAt للبطاقة (لحظة إثبات الدفع)، وcreatedAt لـCOD
// وإنستاباي (الطلب بيتأكد بالإنشاء). وقت تنفيذ الـworker ما بيدخلش في الحساب،
// فإعادة المحاولة بعد ساعة أو يوم بتفضل بنفس event_time.
// ميتا بترفض event_time أقدم من ٧ أيام، فلو الوقت المحفوظ أقدم من ٦ أيام
// بنستخدم وقت الإرسال بدل ما يترفض الحدث.
const MAX_EVENT_AGE_MS = 6 * 24 * 60 * 60 * 1000;
// ساعة المتصفح ممكن تكون مقدَّمة، فيتخزن وقت شراء في المستقبل. أي وقت أبعد
// من خمس دقائق للأمام يعتبر غير معقول ونستخدم وقت الإرسال بدلًا منه.
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

function purchaseEventTime(attempt, nowMs) {
  const stored = Date.parse(String(attempt?.paidAt || attempt?.createdAt || ""));
  if (!Number.isFinite(stored)) return Math.floor(nowMs / 1000);
  if (nowMs - stored > MAX_EVENT_AGE_MS) return Math.floor(nowMs / 1000);
  if (stored - nowMs > MAX_FUTURE_SKEW_MS) return Math.floor(nowMs / 1000);
  return Math.floor(stored / 1000);
}

// رابط المصدر مع orderId في الـ query دايمًا: لو الصفحة المحفوظة فيها
// #fragment، اللصق النصّي كان بيحط البارامتر جوّه الـ fragment.
function purchaseSourceUrl(sourceUrl, orderId) {
  try {
    const url = new URL(String(sourceUrl || SITE_PURCHASE_SOURCE_URL));
    url.searchParams.set("orderId", orderId);
    return url.toString();
  } catch (_) {
    const fallback = new URL(SITE_PURCHASE_SOURCE_URL);
    fallback.searchParams.set("orderId", orderId);
    return fallback.toString();
  }
}

export async function buildSiteOrderPurchasePayload(attempt, { now = () => Date.now() } = {}) {
  const orderId = String(attempt?.orderId || "").trim();
  if (!orderId) throw new Error("site_purchase_requires_order_id");
  const customer = attempt.customer || {};
  const financials = attempt.financials || {};
  const meta = attempt.meta || {};
  const lineItems = Array.isArray(financials.lineItems) ? financials.lineItems : [];

  const [em, ph, fn, ln, ct, st, zp] = await Promise.all([
    sha256(customer.email),
    sha256(normalizePhoneForMetaHash(customer.phone)),
    sha256(customer.firstName),
    sha256(customer.lastName),
    sha256(normalizePlaceForMetaHash(customer.city)),
    sha256(normalizePlaceForMetaHash(customer.governorate)),
    sha256(normalizePostalCodeForMetaHash(customer.postalCode)),
  ]);

  const userData = {};
  if (meta.fbp) userData.fbp = String(meta.fbp);
  if (meta.fbc) userData.fbc = String(meta.fbc);
  // عنوان العميل والـuser agent: اتحفظوا على المحاولة وقت الإنشاء من رؤوس
  // طلب العميل، ومطلوبين لأحداث الموقع عند ميتا. غيابهم ما بيمنعش الإرسال.
  if (meta.ip) userData.client_ip_address = String(meta.ip);
  if (meta.ua) userData.client_user_agent = String(meta.ua);
  if (em) userData.em = em;
  if (ph) userData.ph = ph;
  if (fn) userData.fn = fn;
  if (ln) userData.ln = ln;
  if (ct) userData.ct = ct;
  if (st) userData.st = st;
  if (zp) userData.zp = zp;
  userData.country = await sha256("eg");
  // نفس قيم external_id و db/ge التي ترسلها باقي الأحداث (src/lib/metaPurchaseIdentity.js)،
  // وبنفس شكل /api/fb-track بالحرف: معرّف الحساب أولًا ثم معرّف المتصفح،
  // وقيمة واحدة تبقى نصًا مش مصفوفة (fb-track route.js:214-216).
  const externalIds = [meta.accountHash, meta.visitorHash].filter(Boolean);
  if (externalIds.length === 1) userData.external_id = externalIds[0];
  else if (externalIds.length) userData.external_id = externalIds;
  if (meta.db) userData.db = meta.db;
  if (meta.ge) userData.ge = meta.ge;

  const contents = lineItems.slice(0, 100).flatMap((line) => {
    const id = String(line?.productHandle || line?.productId || line?.id || "").trim();
    const quantity = Number(line?.quantity ?? line?.qty);
    if (!id || !Number.isFinite(quantity) || quantity <= 0) return [];
    const item = { id: getCatalogId(id, line?.selectedColor), quantity };
    const price = Number(line?.price);
    if (Number.isFinite(price) && price >= 0) item.item_price = price;
    return [item];
  });

  const customData = {
    currency: String(financials.currency || "EGP").toUpperCase(),
    value: toAmount(financials.total),
    order_id: orderId,
    content_type: "product",
  };
  if (contents.length) {
    customData.contents = contents;
    customData.content_ids = contents.map((item) => item.id);
    customData.num_items = contents.reduce((sum, item) => sum + item.quantity, 0);
  }

  return {
    data: [
      {
        event_name: "Purchase",
        // نفس الـ id اللي المتصفح و/api/fb-track بيستخدموه — Meta تدمج النسختين.
        event_id: `Purchase-${orderId}`,
        event_time: purchaseEventTime(attempt, now()),
        action_source: "website",
        // الصفحة اللي العميل كان عليها وقت الشراء (اتحفظت مع المحاولة)،
        // وإلا الشيك آوت. مش thank-you ثابت لكل الطرق.
        event_source_url: purchaseSourceUrl(meta.sourceUrl, orderId),
        user_data: userData,
        custom_data: customData,
      },
    ],
  };
}

/** يرسل Purchase الموقع من المستند المخزّن. ما بيرميش: بيرجع {sent|skipped}. */
export async function sendSiteOrderPurchase(attempt, {
  fetchImpl = fetch,
  token = process.env.FB_CONVERSIONS_TOKEN,
  now = () => Date.now(),
  isTest = false,
} = {}) {
  if (isTest) return { sent: false, skipped: true, reason: "test" };
  let payload;
  try {
    payload = await buildSiteOrderPurchasePayload(attempt, { now });
  } catch (error) {
    return { sent: false, skipped: true, reason: "invalid_order", error: error?.message };
  }
  return postPurchasePayload(payload, { fetchImpl, token });
}

async function postPurchasePayload(payload, {
  fetchImpl = fetch,
  token = process.env.FB_CONVERSIONS_TOKEN,
} = {}) {
  if (!token) return { sent: false, skipped: true, reason: "not_configured" };

  const url = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${META_PIXEL_ID}/events?access_token=${token}`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        // 4xx رفض حقيقي: إعادة الإرسال مش هتصلحه.
        if (response.status < 500) {
          return { sent: false, status: response.status, eventsReceived: body?.events_received ?? null, error: "meta_rejected" };
        }
        if (attempt < 2) continue;
        return { sent: false, status: response.status, error: "meta_unavailable" };
      }
      return { sent: true, status: response.status, eventsReceived: body?.events_received ?? null, fbtraceId: body?.fbtrace_id || "" };
    } catch (error) {
      if (attempt < 2) continue;
      return { sent: false, error: "meta_unreachable", message: error?.message };
    }
  }
  return { sent: false, error: "meta_unavailable" };
}
