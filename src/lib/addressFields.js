// ============================================
// 📍 حقول عنوان واحد للشيك أوت والحساب
// ============================================
//
// صفحة الشيك أوت بتكتب عنوان الشحنة بثلاثة أسماء محددة، وبوسطة بيقرا
// نفس الأسماء (`src/app/api/admin/orders/[id]/send-to-bosta/route.js`):
//   Shipping Address1 / Shipping City / Shipping Province
// ونموذج الحساب كان بيكتب زوج تاني (Default Address …) بمصدر مختلف
// (قائمة محافظات + حقل نصي حر)، فالعنوان المحفوظ في الحساب ما كانش
// بالضرورة هو نفسه اللي بيتحوّل لشحنة.
//
// الملف ده مصدر واحد للاشتقاق: اختيار منطقة من نفس بحث الشيك أوت
// (`/api/bosta/area-search`) بيدي `city = area.name` و`governorate =
// area.governorate` بالحرف، والزوج المخزَّن بيطلع من نفس الدالة.

export const SHIPPING_ADDRESS_FIELDS = Object.freeze({
  address: "Shipping Address1",
  city: "Shipping City",
  province: "Shipping Province",
});

/** المنطقة المختارة → نفس القيمتين اللي الشيك أوت بيحطهما في الفورم. */
export function areaSelection(area) {
  return {
    city: String(area?.name || ""),
    governorate: String(area?.governorate || ""),
  };
}

/** عنوان الحساب → زوج حقول الشحنة اللي بوسطة بيقراه، بنفس الأسماء. */
export function shippingAddressFields({ address = "", city = "", governorate = "" } = {}) {
  return {
    [SHIPPING_ADDRESS_FIELDS.address]: String(address || "").trim(),
    [SHIPPING_ADDRESS_FIELDS.city]: String(city || "").trim(),
    [SHIPPING_ADDRESS_FIELDS.province]: String(governorate || "").trim(),
  };
}
