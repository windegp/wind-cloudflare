// تسميات عربية لعلامات الدفعة المتأخرة على الطلب — وحدة نقية (بلا سيرفر)
// لأن صفحة الطلب في الأدمن مكوّن عميل.

export const PAYMENT_REVIEW_LABELS = {
  amount_or_currency_mismatch: "مبلغ أو عملة مختلفة — راجع أو اردد",
  transaction_reference_missing: "بدون مرجع عملية — راجع مع كاشير",
  order_shipped: "الطلب جُهّز أو شُحن — أوقف التحصيل أو اردد المبلغ",
  order_closed: "الطلب ملغي — اردد المبلغ",
  second_successful_transaction: "دفعة ثانية على طلب مدفوع — راجع واسترد",
  order_deleted: "لا يوجد طلب بهذا الرقم — اردد المبلغ",
};

/** { text, tone } لعلامة المراجعة، أو null لو لا توجد مراجعة. */
export function paymentReviewBadge(order) {
  const review = order?.["Payment Review"];
  if (!review || typeof review !== "object") return null;
  const reason = String(review.reason || "");
  return {
    text: PAYMENT_REVIEW_LABELS[reason] || "دفعة تحتاج مراجعة",
    tone: "review",
    reason,
  };
}

/** { text, tone } لدفعة سُجّلت على الطلب (بلا مراجعة). */
export function latePaymentBadge(order) {
  const late = order?.["Late Payment"];
  if (!late || typeof late !== "object" || late.applied !== true) return null;
  return { text: "دفعة كارت متأخرة سُجّلت على الطلب", tone: "applied" };
}
