// ============================================
// 🚚 CHECKOUT SHIPPING NOTE — ملاحظة تغيّر سعر الشحن
// ============================================
//
// المحافظة هي اللي بتحدد سعر الشحن، فأي تغيير فيها بيعمل quote جديد من
// السيرفر. الملاحظة دي بتظهر للعميل تحت سطر الشحن — بس لما السعر يتغيّر
// فعلاً، مش مع كل تغيير محافظة (لو المحافظتين نفس السعر مفيش داعي نزعّج
// حد). النص ثابت بدون اسم محافظة وبدون رقم، عشان مايتعارضش مع القيمة
// اللي بتظهر جنبه من رد السيرفر.
//
// الدالة هنا نقية عشان تتاختبار لوحدها؛ الصفحة بتستخدمها في مكان واحد.

export const SHIPPING_NOTE_TEXT = "تم تحديث سعر الشحن بناءً على محافظتك";

// null/undefined/"" مش سعر — Number(null) بيرجّع 0، وده مش تغيير سعر.
function isAmount(value) {
  if (value === null || value === undefined || value === "") return false;
  return Number.isFinite(Number(value));
}

// previous/next: { governorate, shipping } — آخر quote وصل، والجديد.
// بترجّع true بس لو المحافظة اتغيّرت والسعر اتغيّر معاها.
export function hasGovernorateShippingChange(previous, next) {
  if (!previous || !next) return false;
  const beforeGovernorate = String(previous.governorate || "").trim();
  const afterGovernorate = String(next.governorate || "").trim();
  if (!beforeGovernorate || !afterGovernorate) return false;
  if (beforeGovernorate === afterGovernorate) return false;
  if (!isAmount(previous.shipping) || !isAmount(next.shipping)) return false;
  const before = Number(previous.shipping);
  const after = Number(next.shipping);
  return Math.abs(before - after) >= 0.01;
}
