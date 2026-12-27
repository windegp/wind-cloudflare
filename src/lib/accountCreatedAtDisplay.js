// تاريخ إنشاء الحساب في لوحة الأدمن — عرض فقط.
//
// المصدر: حقل `accountCreatedAt` على مستند العميل نفسه، كما هو. مفيش أي اشتقاق
// ومفيش بديل: مش بنقرأ `Orders` ولا بنحسب «أقدم طلب». لو الحقل غايب أو مش تاريخ
// صالح، بنقول «غير متاح» بدل ما نخمّن.
//
// نفس قاعدة السيرفر في `readAccountCreatedAtDetailed`: القيمة المعتبرة هي نص
// ISO. أي نوع تاني (رقم، كائن، مصفوفة) = غير متاح، ولو كان ممكن يتفسّر كتاريخ —
// لأن مصدره مش الحقل اللي بيكتبه مسار الحساب.

import { formatDate } from "@/app/account/accountFormat";

export const ACCOUNT_DATE_MISSING_LABEL = "غير متاح";

const LEADING_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * عرض تاريخ إنشاء الحساب.
 * @returns {{ text: string, ok: boolean, ms: number|null }}
 *   ok=false معناها: القيمة غايبة أو غير قابلة للتحقق، والنص «غير متاح».
 */
export function accountCreatedAtDisplay(value) {
  const missing = { text: ACCOUNT_DATE_MISSING_LABEL, ok: false, ms: null };
  if (typeof value !== "string") return missing;
  const raw = value.trim();
  if (!raw) return missing;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return missing;
  // تاريخ مستحيل في التقويم (٣٠ فبراير) بيتدحرج في JS لتاريخ تاني؛ ما نعرضهوش
  // كأنه مؤكد. المقارنة بتتم على التاريخ الميلادي المكتوب نفسه.
  const match = LEADING_DATE.exec(raw);
  if (match) {
    const [, year, month, day] = match;
    const parsed = new Date(ms);
    const sameDay = parsed.getUTCFullYear() === Number(year)
      && parsed.getUTCMonth() + 1 === Number(month)
      && parsed.getUTCDate() === Number(day);
    if (!sameDay) return missing;
  }
  return { text: formatDate(ms), ok: true, ms };
}
