// ============================================
// 🏷️ تعريف معرّف العميل — قاعدة واحدة للسيرفر والواجهة
// ============================================
//
// المطابقة على السيرفر (`customerDocumentDelete`) وتأكيد الكتابة في
// الواجهة (`customerDeleteConfirm`) لازم يصنّفوا نفس المعرّف بنفس الطريقة،
// وإلا يبقى في عميل السيرفر يقبله والواجهة ترفضه (أو العكس).
//
// القاعدة:
//   email — فيه "@"
//   phone — مكتوب كتليفون: أرقام فقط، ويُسمح بـ + والمسافات والأقواس
//           والشرطات، و٨ أرقام على الأقل
//   id    — أي حاجة تانية (معرّف مستند حرفي، زي WIND-12345678)
//
// ليه الشرط ده مهم: "WIND-12345678" فيه ٨ أرقام، لكنه مش تليفون —
// لو اتقال عليه تليفون، عميل مفتاحه المعرّف ده وما لوش إيميل/تليفون
// يبقى مش قابل للتأكيد أصلًا. والتصنيف هنا واحد للطرفين.
//
// الملف ده مستقل تمامًا (بلا أي استيراد) عشان يُستورد في كود السيرفر
// وفي مكوّنات المتصفح ويُختبر لوحده.

const DIGITS = /[0-9]/g;
// أرقام، ويُسمح بـ + في الأول، ومسافات/أقواس/شرطات كفواصل كتابة.
const PHONE_SHAPE = /^\+?[0-9][0-9\s()\-]*$/;
const MIN_PHONE_DIGITS = 8;

/** أرقام فقط (نفس تطبيع الهاتف المتبع في الحذف العام). */
export function digitsOnly(value) {
  return String(value ?? "").match(DIGITS)?.join("") || "";
}

/** مفتاح مقارنة الهاتف: آخر ١٠ أرقام لو الرقم ١٠ أو أكتر، وإلا الأرقام كما هي. */
export function phoneKey(value) {
  const digits = digitsOnly(value);
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** هل القيمة مكتوبة كتليفون؟ (حروف = لأ، حتى لو جوّاها ٨ أرقام) */
export function isPhoneShaped(value) {
  const text = String(value ?? "").trim();
  if (!text || !PHONE_SHAPE.test(text)) return false;
  return digitsOnly(text).length >= MIN_PHONE_DIGITS;
}

/**
 * تصنيف المعرّف: email | phone | id | "" (فاضي).
 * نفس الدالة بيستدعيها المطابق على السيرفر وتأكيد الواجهة.
 */
export function identifierKind(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (text.includes("@")) return "email";
  if (isPhoneShaped(text)) return "phone";
  return "id";
}
