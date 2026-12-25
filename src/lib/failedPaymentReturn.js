// الرجوع من بوابة الدفع بعد فشل: العميل يعود للشيك آوت وبياناته كما هي.
import { failureOrderId } from "@/lib/failureRecovery";

export const FAILED_PAYMENT_TEXT = "تعذر التحقق من دفعتك. حاول مرة أخرى أو استخدم طريقة دفع مختلفة.";
export const CHECKOUT_PROMO_KEY = "wind_checkout_promo_v1";

/** null لو الزيارة عادية؛ وإلا ما حُفظ من آخر محاولة في نفس التاب. */
export function readFailedPaymentReturn(search, storage) {
  const params = new URLSearchParams(search || "");
  if (params.get("payment") !== "failed") return null;
  const orderId = failureOrderId(params);
  const result = { orderId, formData: null, quoteToken: "", promoCode: "" };
  try {
    const saved = JSON.parse(storage.getItem("wind_durable_request_v1") || "null");
    // بيانات محاولة أخرى لا تُستخدم لرقم طلب مختلف.
    if (!saved || (orderId && saved.orderId !== orderId)) return result;
    result.orderId = orderId || saved.orderId || null;
    result.formData = Object.fromEntries(
      Object.entries(saved.formData || {}).filter(([, value]) => typeof value === "string"));
    result.quoteToken = typeof saved.quoteToken === "string" ? saved.quoteToken : "";
    result.promoCode = storage.getItem(CHECKOUT_PROMO_KEY) || "";
  } catch (_) { /* تخزين تالف: نعرض الرسالة فقط */ }
  return result;
}
