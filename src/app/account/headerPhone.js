// منطق رقم الهاتف في رأس الملف الشخصي — دوال خالصة، تُختبر مباشرة.
// لا JSX هنا عمدًا: ملف اختبار يستطيع استيراده بلا حِمل مكوّنات.

import { maskPhone } from "@/app/account/accountFormat";

/** رقم محلي من أي كتابة: +20 / 0020 / 0 في الأول بتتشال. */
export function phoneLocal(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.replace(/^(0020|20|0)/, "").slice(0, 10);
}

/** الرقم بالشكل المحفوظ في الموقع (٠١…)، أو فراغ لو مش عشرة أرقام. */
export function phoneStored(local) {
  const digits = String(local || "").replace(/\D/g, "");
  return digits.length === 10 ? `0${digits}` : "";
}

/**
 * رقم الرأس بعد حفظ ناجح. لو الرقم اللي جاي من السيرفر متعَّم (نقاط)، الحفظ
 * بيفضل معتّم بنفس الشكل — التعديل ما بيكشفش رقمًا كان السيرفر بيخفيه.
 */
export function headerPhoneAfterSave(propPhone, savedValue) {
  // مسح الرقم: الرأس يفضى فورًا (مفيش قناع على لا شيء، ومفيش رقم قديم عالق).
  if (!String(savedValue ?? "").trim()) return "";
  const saved = savedPhoneOf(savedValue);
  if (!saved) return String(propPhone || "");
  return String(propPhone || "").includes("\u2022") ? maskPhone(saved) : saved;
}


/**
 * الرقم بالشكل المحفوظ من أي شكل (١٠ أرقام محلية أو ١١ تبدأ بـ٠).
 * الحفظ يبعت الرقم بالشكل المحفوظ أصلًا، فالدالة بتقبل الشكلين.
 */
function savedPhoneOf(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) return digits;
  if (digits.length === 10) return `0${digits}`;
  return "";
}

/** القيمة الابتدائية للرأس: نفس ما وصّل من السيرفر، بلا أي تغيير. */
export function headerPhoneInitial(propPhone) {
  return String(propPhone || "");
}
