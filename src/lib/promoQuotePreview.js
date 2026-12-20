// بصمة بسيطة لحساب الكود اللي رجع من /api/validate-promo.
// الهدف: نعرف إن الحساب ده اتعمل بنفس مدخلات الـquote الحالية، فنعرضه بدل ما
// نعمل نداء /api/checkout-quote تاني بنفس البيانات. البصمة للعرض فقط؛
// التسعير النهائي عند التأكيد لسه بيجي من السيرفر (quote جديد + توكن).

function text(value) {
  return String(value ?? "");
}

export function buildPromoQuoteFingerprint({
  code = "",
  cartItems = [],
  customerEmail = "",
  customerPhone = "",
  governorate = "",
  customerChoiceGiftSelections = [],
  offerGiftSelections = {},
} = {}) {
  const lines = (Array.isArray(cartItems) ? cartItems : []).map((item) => [
    text(item?.id),
    text(item?.productId),
    text(item?.handle ?? item?.productHandle),
    Number(item?.qty) || 0,
    text(item?.selectedSize),
    text(item?.selectedColor),
    text(item?.bundleGroupId),
  ]);

  const gifts = (Array.isArray(customerChoiceGiftSelections) ? customerChoiceGiftSelections : []).map((selection) => [
    text(selection?.selectionId),
    text(selection?.id ?? selection?.productId),
    text(selection?.selectedSize),
    text(selection?.selectedColor),
  ]);

  const offerGifts = Object.keys(offerGiftSelections || {})
    .sort()
    .map((key) => [key, text(offerGiftSelections[key])]);

  return JSON.stringify({
    code: text(code).trim().toUpperCase(),
    lines,
    gifts,
    offerGifts,
    email: text(customerEmail).trim().toLowerCase(),
    phone: text(customerPhone).replace(/\D/g, ""),
    governorate: text(governorate).trim(),
  });
}
