// ============================================
// ☎️ تطبيع رقم الموبايل المصري
// ============================================
//
// العميل بيكتب الرقم بأشكال كتير، والحساب بيرجّعه له مُسبقًا من ملفه بصيغة
// دولية (+201055351494). كل الأشكال دي لازم تتحوّل لصيغة واحدة محلية
// (01xxxxxxxxx) قبل التحقق وقبل أي إرسال للسيرفر — وإلا الفاليديشن بيرفض
// رقم صحيح.
//
// المقبول: 010/011/012/015 فقط (بادئات الموبايل المصرية)، و11 رقم محليًا.
// أي بادئة تانية أو طول مختلف = "" (مرفوض)، مش «نقرّبه لأقرب شكل».

const LOCAL = /^01[0125]\d{8}$/;

/**
 * يرجّع الرقم بالصيغة المحلية 01xxxxxxxxx، أو "" لو مش موبايل مصري.
 * بيتقبل: 01xxxxxxxxx، +201xxxxxxxxx، 00201xxxxxxxxx، 201xxxxxxxxx،
 * وأي مسافات أو شرطات أو أقواس أو نقاط بين الأرقام.
 */
export function normalizeEgyptMobile(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  // مقدمة الدولة: 0020 ثم 20 (بعد إزالة + من الأرقام).
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && digits.length === 12) digits = digits.slice(2);
  // الصيغة بلا صفر بادئ: 1xxxxxxxxx.
  if (digits.length === 10 && digits.startsWith("1")) digits = `0${digits}`;
  return LOCAL.test(digits) ? digits : "";
}

/** الصيغة الدولية المعروضة/المخزَّنة للعرض: +201xxxxxxxxx، أو "" لو مش صالح. */
export function toInternationalMobile(value) {
  const local = normalizeEgyptMobile(value);
  return local ? `+20${local.slice(1)}` : "";
}
