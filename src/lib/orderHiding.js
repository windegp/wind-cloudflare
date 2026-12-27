// إخفاء الطلب من جهة العميل — العلامة على مستند `Orders` نفسه، والفرض على السيرفر.
//
// ليه على المستند: الإخفاء لازم يفضل بعد إعادة التحميل وعلى أي جهاز، وما ينفعش
// يكون حالة في المتصفح. والقراءة بتعتبر `customerHidden === true` فقط مخفيًا؛
// أي قيمة تانية أو غياب الحقل = ظاهر، فالطلبات القديمة ما بتتأثرش.
//
// والقاعدة الأهم: الإخفاء مش «إخفاء بصري». الصف المخفي ما بيتبنيش أصلًا في أي
// مسار بيرجّع طلبات للعميل (accountOrders.js وgoogleProfile.js)، فما بيوصلش
// للمتصفح ولا كمعتّم.

export const HIDDEN_FIELD = "customerHidden";
export const HIDDEN_AT_FIELD = "customerHiddenAt";
export const HIDDEN_SOURCE_FIELD = "customerHiddenSource";

/** آخر ١٠ أرقام: نفس مفتاح المقارنة المستخدم في بقية مسارات الحساب. */
export function phoneMatchKey(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** الصف مخفي؟ (`true` بالحرف فقط — أي قيمة تانية = ظاهر). */
export function isCustomerHiddenOrder(data) {
  return data?.[HIDDEN_FIELD] === true;
}

/** حقول الإخفاء: علامة + وقت + مصدر الجلسة (هاتف/جوجل). */
export function hideOrderFields({ source, now = Date.now() }) {
  return {
    [HIDDEN_FIELD]: true,
    [HIDDEN_AT_FIELD]: new Date(now).toISOString(),
    [HIDDEN_SOURCE_FIELD]: source === "google" ? "google" : "phone",
  };
}

/** الإظهار: بيشيل العلامة ويسيب وقت الإخفاء كأثر (بلا مسح تاريخ). */
export function unhideOrderFields() {
  return { [HIDDEN_FIELD]: false };
}

/**
 * ملكية الطلب للجلسة الحالية: رقم الهاتف المؤكد، أو حساب Google المربوط.
 * بلا أي استثناء — مفيش إخفاء أو إظهار لطلب مش بتاع الجلسة.
 */
export function orderOwnedBy(data = {}, { phone = "", googleSub = "" } = {}) {
  const sub = String(data?.accountGoogleSub || "");
  if (googleSub && sub && sub === String(googleSub)) return true;
  const wanted = phoneMatchKey(phone);
  if (!wanted) return false;
  return [data?.Phone, data?.["Default Address Phone"]]
    .some((value) => phoneMatchKey(value) === wanted);
}
