// تاريخ إنشاء الحساب في لوحة الأدمن — عرض فقط.
//
// المصدر: حقل `accountCreatedAt` على مستند العميل نفسه، كما هو. مفيش أي اشتقاق
// ومفيش بديل: مش بنقرأ `Orders` ولا بنحسب «أقدم طلب». لو الحقل غايب أو مش
// بالصيغة اللي بيكتبها التطبيق، بنقول «غير متاح» بدل ما نخمّن.
//
// الصيغة المقبولة واحدة، ومثبتة من الكاتب الوحيد للحقل:
//   `src/lib/customerAccount.js:168-169` (دالة `attachAccountFields`):
//     accountCreatedAt: existing?.data?.accountCreatedAt
//       || new Date(accountCreatedAtMs ?? now).toISOString()
//   ⇒ `Date#toISOString()` بالحرف: `YYYY-MM-DDTHH:mm:ss.sssZ` (UTC، ٣ أرقام كسر، Z).
//   ونفس الكتابة كانت في النسخ السابقة (`54330093` و`a89bdfb8`)، فمافيش صيغة
//   تاريخية تانية كتبها التطبيق. والقيمة المخزَّنة ما بتتكتبش فوقها أبدًا.
//
// ليه مش `Date.parse` لوحده: بيفسر صيغ مش ISO زي "December 21, 2026" و
// "12/21/2026" و"2026-12-21 09:15:00" — وده تخمين لتاريخ مكتوب بصيغة غريبة على
// الحقل، مش قراءة. الرفض هنا مقصود: الحقل اللي مش بالصيغة المكتوبة = غير متاح.

import { formatDate } from "@/app/account/accountFormat";

export const ACCOUNT_DATE_MISSING_LABEL = "غير متاح";

// نفس الشكل اللي `toISOString()` بينتجه: تاريخ + وقت + ٣ أرقام كسر + Z.
export const ACCOUNT_CREATED_AT_FORMAT = "YYYY-MM-DDTHH:mm:ss.sssZ";

const WRITTEN_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * تحويل القيمة إلى مللي ثانية فقط لو كانت بالصيغة اللي بيكتبها التطبيق.
 * @returns {number|null} null لأي قيمة غايبة أو بصيغة تانية أو تاريخ مستحيل.
 */
export function parseAccountCreatedAt(value) {
  if (typeof value !== "string") return null;
  // بلا `trim`: القيمة بمسافة في الأول أو الآخر مش القيمة اللي بيكتبها التطبيق،
  // فبترفض. المطابقة حرفية من غير أي تسامح.
  const raw = value;
  if (!raw || !WRITTEN_FORMAT.test(raw)) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  // المطابقة العكسية هي اللي بترفض التواريخ المستحيلة (٣٠ فبراير بيتدحرج في JS
  // لتاريخ تاني) وأي انزياح: لازم القيمة تُعاد بنفس النص بالحرف.
  if (new Date(ms).toISOString() !== raw) return null;
  return ms;
}

/**
 * عرض تاريخ إنشاء الحساب.
 * @returns {{ text: string, ok: boolean, ms: number|null }}
 *   ok=false معناها: القيمة غايبة أو مش بالصيغة المكتوبة، والنص «غير متاح».
 */
export function accountCreatedAtDisplay(value) {
  const ms = parseAccountCreatedAt(value);
  if (ms === null) return { text: ACCOUNT_DATE_MISSING_LABEL, ok: false, ms: null };
  return { text: formatDate(ms), ok: true, ms };
}
