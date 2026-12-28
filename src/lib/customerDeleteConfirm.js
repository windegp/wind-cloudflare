// ============================================
// ⌨️ تأكيد كتابة معرّف العميل قبل الحذف
// ============================================
//
// المودال بيطلب من المالك يكتب إيميل العميل أو تليفونه قبل ما زر الحذف
// يتفتح. القواعد هنا **نفس** قواعد السيرفر بالحرف، لأن التصنيف والمقارنة
// الاتنين جايين من `customerIdentifier`:
//   - email: مقارنة بلا حساسية لحالة الحروف.
//   - phone: مكتوب كتليفون (أرقام/+ ومسافات/أقواس/شرطات) ومفتاح آخر ١٠
//     أرقام متساوي. أي حرف = رفض، حتى لو الأرقام جوّاه مطابقة.
//   - id: معرّف مستند حرفي (زي WIND-12345678) — بيتقارن كمعرّف، مش
//     كتليفون، حتى لو فيه ٨ أرقام.
//
// الملف مستقل عن أي كود سيرفر عشان يُستورد في الصفحة (client) ويُختبر لوحده.

import { identifierKind, isPhoneShaped, phoneKey } from "@/lib/customerIdentifier";

export { phoneKey as phoneKeyOf };

/**
 * هل الكتابة اليدوية تطابق المعرّف اللي هيتم الحذف بيه؟
 * نفس تصنيف السيرفر: لو المعرّف تليفون، الإدخال لازم يكون مكتوب كتليفون
 * ومفتاحه متساوي؛ ولو المعرّف إيميل أو معرّف مستند، مقارنة نصية بلا
 * حساسية لحالة الحروف.
 */
export function confirmMatchesIdentifier(typed, identifier) {
  const input = String(typed ?? "").trim();
  const ident = String(identifier ?? "").trim();
  if (!input || !ident) return false;

  if (identifierKind(ident) === "phone") {
    if (!isPhoneShaped(input)) return false;
    return phoneKey(input) === phoneKey(ident);
  }
  return input.toLowerCase() === ident.toLowerCase();
}
