// ============================================
// ⌨️ تأكيد كتابة معرّف العميل قبل الحذف
// ============================================
//
// المودال بيطلب من المالك يكتب إيميل العميل أو تليفونه قبل ما زر الحذف
// يتفتح. القاعدة هنا **نفس** قواعد المطابقة على السيرفر
// (`identifierMatchesCustomer`): الإيميل بلا حساسية لحالة الحروف،
// والتليفون بمفتاح آخر ١٠ أرقام.
//
// لكن الإدخال البشري مش زي قيمة مخزّنة: "abc01055351494" فيه نفس أرقام
// التليفون، ومش مقبول. فالتليفون لازم يكون مكتوب كتليفون: أرقام فقط،
// ويُسمح بـ + والمسافات والأقواس والشرطات (أشكال الكتابة المعتادة).
//
// الملف ده مستقل عن أي كود سيرفر عشان يُستورد في الصفحة (client) ويُختبر
// لوحده.

const PHONE_SHAPE = /^\+?[0-9][0-9\s()\-]*$/;
const DIGITS = /[0-9]/g;

export function digitsOf(value) {
  return String(value ?? "").match(DIGITS)?.join("") || "";
}

/** مفتاح التليفون: آخر ١٠ أرقام لو ١٠ أو أكتر، وإلا الأرقام كما هي. */
export function phoneKeyOf(value) {
  const digits = digitsOf(value);
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * هل الكتابة اليدوية تطابق المعرّف اللي هيتم الحذف بيه؟
 * - إيميل: مقارنة نصية بلا حساسية لحالة الحروف.
 * - تليفون: أرقام/+ ومسافات/شرطات فقط، ومفتاح آخر ١٠ أرقام متساوي.
 * - معرّف مستند: مقارنة حرفية.
 * أي حرف في إدخال التليفون = رفض، حتى لو الأرقام جوّاه مطابقة.
 */
export function confirmMatchesIdentifier(typed, identifier) {
  const input = String(typed ?? "").trim();
  const ident = String(identifier ?? "").trim();
  if (!input || !ident) return false;

  const identDigits = digitsOf(ident);
  const identIsPhone = !ident.includes("@") && identDigits.length >= 8;

  if (identIsPhone) {
    if (!PHONE_SHAPE.test(input)) return false;
    const typedDigits = digitsOf(input);
    if (typedDigits.length < 8) return false;
    return phoneKeyOf(input) === phoneKeyOf(ident);
  }
  return input.toLowerCase() === ident.toLowerCase();
}
