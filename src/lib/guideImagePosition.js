// تمركز صورة موضوع «دليل الشراء» رأسياً أثناء العرض (object-position).
// القيمة نسبة مئوية: 0 = إظهار أعلى الصورة، 50 = المنتصف، 100 = أسفلها.
// الافتراضي 20 (منزّل لتحت شوية) بطلب إسلام 2026-12-15: الصور الحالية
// كانت محتاجة تنزل لتحت عشان يبان الجزء اللي فوق أكتر.
// ملف خفيف آمن للعميل: بيستخدمه الكارت والأدمن والسيرفر معًا.
export const DEFAULT_GUIDE_IMAGE_POSITION_Y = 20;

export function normalizeGuideImagePositionY(value) {
  const number = typeof value === "string" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number)) {
    return DEFAULT_GUIDE_IMAGE_POSITION_Y;
  }
  return Math.min(100, Math.max(0, Math.round(number)));
}

export function isValidGuideImagePositionY(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  );
}

export function guideImageObjectPosition(guide) {
  return `center ${normalizeGuideImagePositionY(guide?.imagePositionY)}%`;
}
