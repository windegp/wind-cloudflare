/**
 * منطق صفحة الفشل: التحقق من حالة الطلب قبل الجزم بأن المبلغ لم يُخصم.
 * لا يقرأ ولا يكتب بنفسه: يُرجع قرارات فقط، فتبقى الصفحة قابلة للاختبار
 * بلا شبكة ولا تخزين.
 */
export const FAILURE_CHECKING_TEXT = "جارٍ التأكد من حالة الدفع…";

/**
 * حين لم نتأكد: لا نجزم بعدم الخصم، ونمنع تكرار الدفع وندل على التواصل.
 */
export const FAILURE_UNCONFIRMED_TEXT =
  "لم نتمكن من تأكيد حالة الدفع الآن. إذا كان المبلغ قد خُصم من حسابك فلا تكرر الدفع، وتواصل معنا وسنراجعه.";

const DURABLE_ORDER_PREFIX = "WIND-D-";

/** المفتاحان اللذان يخزّن فيهما الشيك آوت الطلب الموقَّع نفسه. */
export const STORED_REQUEST_KEYS = ["wind_durable_request_v1", "pendingOrder"];

/** رقم طلبنا من معاملات الرجوع: كاشير قد يضع معرّفه في orderId. */
export function failureOrderId(params) {
  if (!params || typeof params.get !== "function") return null;
  return [params.get("merchantOrderId"), params.get("orderId")]
    .find(value => typeof value === "string" && value.startsWith(DURABLE_ORDER_PREFIX)) || null;
}

/**
 * التوكن الموقَّع للمحاولة نفسها فقط: إيصال طلب آخر لا يُستخدم للتحقق
 * (رقم في الرابط لا يُستبدل برقم غيره، نفس قاعدة الإيصالات المحفوظة).
 */
export function storedQuoteToken(storage, orderId) {
  if (!storage || typeof orderId !== "string" || !orderId) return "";
  for (const key of STORED_REQUEST_KEYS) {
    try {
      const parsed = JSON.parse(storage.getItem(key) || "null");
      if (parsed && parsed.orderId === orderId &&
          typeof parsed.quoteToken === "string" && parsed.quoteToken) return parsed.quoteToken;
    } catch (_) { /* تخزين تالف لا يمنع عرض الصفحة */ }
  }
  return "";
}

/**
 * رابط الإيصال: بلا paymentStatus وبلا signature، فلا يعيده middleware
 * إلى /failure ولا تتكوّن حلقة تحويل.
 */
export function paidThankYouUrl(orderId) {
  return `/thank-you?orderId=${encodeURIComponent(orderId)}`;
}

/** قرار الصفحة بعد الفحص: تحويل إلى الإيصال، أو صياغة متحفظة. */
export function resolveFailureCheck({ ok, status, orderId } = {}) {
  const normalized = String(status || "").trim().toLowerCase();
  if (ok && orderId && (normalized === "paid" || normalized === "confirmed")) {
    return { redirectTo: paidThankYouUrl(orderId) };
  }
  return { notice: FAILURE_UNCONFIRMED_TEXT };
}
