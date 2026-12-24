/**
 * القاعدة الواحدة لحالة الدفع في رجوع كاشير، يستخدمها middleware و
 * isKashierFailureRedirect معًا فلا تختلف إحداهما عن الأخرى.
 *
 * الحقيقة من الإنتاج: محاولة بطاقة فاشلة رجعت بـ
 *   /thank-you?paymentStatus=serverError&merchantOrderId=...&currency=EGP&amount=865.00
 * أي أن كاشير لا يحصر الفشل في FAILURE.
 *
 * القاعدة: `paymentStatus` موجود وقيمته (بلا حساسية لحالة الأحرف) ليست SUCCESS
 * ولا PENDING ⇒ فشل. غياب المعامل ليس فشلًا (رجوع النجاح قد يصل بلا معامل)،
 * وPENDING ليس فشلًا (الدفع لم يُحسم بعد، والصفحة ترسم حالة انتظار محايدة).
 */
export const KASHIER_SUCCESS_VALUE = "SUCCESS";
export const KASHIER_PENDING_VALUE = "PENDING";

/** هل قيمة paymentStatus في الرجوع تعني فشلًا؟ */
export function isKashierFailureStatus(paymentStatus) {
  const value = String(paymentStatus == null ? "" : paymentStatus).trim();
  if (!value) return false;
  const normalized = value.toUpperCase();
  if (normalized === KASHIER_SUCCESS_VALUE || normalized === KASHIER_PENDING_VALUE) return false;
  return true;
}
