import { isKashierFailureStatus } from "@/lib/kashierReturnStatus";

/** Durable status UI belongs only to durable order IDs, never to an empty legacy receipt. */
export function resolveThankYouState(orderId, records = []) {
  const durableId = typeof orderId === "string" && orderId.startsWith("WIND-D-");
  const parsed = records.flatMap(value => {
    if (!value) return [];
    try { const item = JSON.parse(value); return item && typeof item === "object" ? [item] : []; }
    catch (_) { return []; }
  });
  const receipt = orderId ? parsed.find(item => item.orderId === orderId) : parsed[0];
  const durable = durableId || (!orderId && receipt?.durable === true);
  return { durable, receipt: receipt || null };
}

/**
 * Kashier's redirect after payment (observed with wallet payments) puts Kashier's
 * own UUID in the orderId query param; our real order id arrives in merchantOrderId.
 * Pick whichever param looks like our id (WIND-...). If neither does, return null so
 * the page falls back to the locally stored receipt instead of matching nothing.
 */
export function resolveThankYouOrderId(orderIdParam, merchantOrderIdParam) {
  return [merchantOrderIdParam, orderIdParam].find(
    (value) => typeof value === "string" && value.startsWith("WIND-")
  ) ?? null;
}

/**
 * Kashier's hosted checkout has one redirect target (`merchantRedirect`) and a
 * boolean `failureRedirect` switch. On a failed attempt it still lands on the
 * merchant redirect, with `paymentStatus=FAILURE`. Treat that as a failure
 * redirect so the thank-you page sends the customer to the failure page
 * instead of showing a confirmation page.
 */
export const CHECKOUT_FAILURE_PATH = "/failure";

export function isKashierFailureRedirect(paymentStatus) {
  // نسخة واحدة من القاعدة، مشتركة مع middleware: لا تُكرَّر هنا.
  return isKashierFailureStatus(paymentStatus);
}

/** Only legacy card receipts belong to the Kashier paid-confirmation branch. */
export function isLegacyCardReceipt(receipt) {
  const method = String(receipt?.paymentMethod || "").toLowerCase();
  return method === "card" || method === "card_success";
}

/**
 * هل يُرسم الإيصال قبل التحقق؟ حين تكون الحالة المحفوظة نفسها قد أكّدها السيرفر:
 * طلب غير بطاقة أكّده رد الإرسال (`confirmed`)، أو طلب بطاقة تأكّد بعد ذلك
 * (ويب هوك أو رجوع موقَّع) وحُفظ بحالة `paid`. الحالة `pending_payment` وحدها
 * تبقى على شاشة الانتظار، لأنها لم تُؤكَّد بعد.
 * الحالة لا تُكتب `confirmed`/`paid` إلا من رد سيرفر، فلا تُبنى على علم محلي.
 */
export const CONFIRMED_RECEIPT_STATUSES = ["confirmed", "paid"];

export function rendersReceiptBeforeVerification(receipt) {
  if (!receipt || typeof receipt !== "object") return false;
  if (receipt.durable !== true) return false;
  // الوسم يُكتب فقط حين أكّد السيرفر الطلب (رد الإرسال أو قراءة الحالة أو رجوع كاشير الموقَّع).
  if (receipt.confirmedByServer !== true) return false;
  return CONFIRMED_RECEIPT_STATUSES.includes(String(receipt.status || "").toLowerCase());
}

/**
 * الحالة الابتدائية لشاشة التحقق في صفحة الشكر.
 * `null` = اعرض الإيصال فورًا؛ نص = اعرض شاشة «التحقق من الطلب».
 */
export function initialThankYouVerification({ orderId, receipt } = {}) {
  const durable = (typeof orderId === "string" && orderId.startsWith("WIND-D-")) || receipt?.durable === true;
  if (!durable) return null;
  if (rendersReceiptBeforeVerification(receipt)) return null;
  return "جاري التحقق من بيانات الطلب.";
}
/**
 * حالة صندوق التأكيد في صفحة الشكر. ترتيب السلطة:
 *   1) رد السيرفر (checkout-status / checkout-verify الموقَّع) — الحالة paid/confirmed
 *   2) رجوع كاشير الموقَّع الذي يقول FAILURE
 *   3) الإيصال المحلي (لا يُثبت دفعًا أبدًا)
 * إيصال بطاقة بلا حالة (وهو ما يخزّنه الشيك آوت لمحاولة البطاقة) = بانتظار،
 * ولا يُعدّ مؤكَّدًا أبدًا. هذا هو العيب الذي جعل دفعًا مرفوضًا يظهر مؤكَّدًا.
 */
export const PAYMENT_VIEW = { CONFIRMED: "confirmed", AWAITING: "awaiting", FAILED: "failed" };

export function resolveThankYouPaymentView({ status, paymentMethod, serverPaid, signedFailure, durable } = {}) {
  const normalized = String(status || "").trim().toLowerCase();
  const method = String(paymentMethod || "").trim().toLowerCase();
  const card = method === "card" || method === "card_success";

  if (serverPaid) return PAYMENT_VIEW.CONFIRMED;
  if (normalized === "paid" || normalized === "confirmed") return PAYMENT_VIEW.CONFIRMED;
  if (signedFailure) return PAYMENT_VIEW.FAILED;
  if (normalized === "failed" || normalized === "declined") return PAYMENT_VIEW.FAILED;
  if (normalized === "pending_payment") return PAYMENT_VIEW.AWAITING;
  // طلب WIND-D- لم يؤكّده السيرفر: بانتظار دائمًا، حتى لو كانت وسيلة الدفع
  // مجهولة. لا يُستنتج التأكيد من غياب الوسيلة (كان هذا يجعل إيصالًا بلا
  // وسيلة يُرسم مؤكَّدًا). وCOD المؤكَّد لا يتأثر لأنه يصل بحالة confirmed.
  if (durable) return PAYMENT_VIEW.AWAITING;
  // بطاقة بلا حالة مؤكَّدة: بانتظار. غير البطاقة غير المؤكَّد يُؤكَّد وقت الإرسال.
  return card ? PAYMENT_VIEW.AWAITING : PAYMENT_VIEW.CONFIRMED;
}

const BOX_COPY = {
  [PAYMENT_VIEW.CONFIRMED]: {
    heading: "تم تأكيد طلبك",
    body: "هتوصلك رسالة تأكيد على بريدك الإلكتروني قريباً.",
  },
  [PAYMENT_VIEW.AWAITING]: {
    heading: "تم حفظ طلبك، وهو بانتظار تأكيد الدفع",
    body: "بمجرد تأكيد الدفع من البنك، ستصل إليك رسالة تأكيد على بريدك الإلكتروني.",
  },
  [PAYMENT_VIEW.FAILED]: {
    heading: "لم تكتمل عملية الدفع",
    body: "لم يتم خصم المبلغ، وطلبك لم يُعتمد. جرّب بطاقة أخرى أو اختر الدفع عند الاستلام.",
  },
};

/** نص الصندوق لكل حالة — الحالة الفاشلة لا تحمل أي صياغة تأكيد. */
export function thankYouBoxCopy(view) {
  return BOX_COPY[view] || BOX_COPY[PAYMENT_VIEW.AWAITING];
}

/**
 * عنوان الصفحة: لا «شكراً» على طلب لم يؤكّده السيرفر، ولا على دفع لم يكتمل.
 * طلب بانتظار التأكيد يأخذ عنوانًا محايدًا، وطلب مؤكَّد وحده يُشكر صاحبه.
 */
export function thankYouHeading(view, firstName) {
  if (view === PAYMENT_VIEW.FAILED) return "لم تكتمل عملية الدفع";
  if (view === PAYMENT_VIEW.AWAITING) return "طلبك محفوظ";
  return firstName ? `شكراً يا ${firstName}!` : `شكراً لثقتك بنا!`;
}

/** علامة النجاح في رأس الصفحة للطلب المؤكَّد وحده. */
export function isCelebratoryPaymentView(view) {
  return view === PAYMENT_VIEW.CONFIRMED;
}
