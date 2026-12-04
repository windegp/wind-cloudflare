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

// الأساس اللي بنقارن بيه سعر السيرفر الجديد: السعر اللي كان معروض للعميل
// وقت ما غيّر المحافظة. لو مش معروف (الصفحة لسه ما جابتش quote)، بنرجع
// لآخر quote وصل. من غير الأساس ده الملاحظة ما كانتش بتظهر لو العميل
// غيّر المحافظة قبل ما يدخل إيميله/تليفونه (مفيش quote قبلها).
export function pickNoteBaseline({ seenShipping, fromGovernorate = "", previousQuote = null }) {
  const hasSeen = seenShipping !== null && seenShipping !== undefined && seenShipping !== "";
  if (hasSeen && Number.isFinite(Number(seenShipping))) {
    return { governorate: String(fromGovernorate || ""), shipping: Number(seenShipping) };
  }
  return previousQuote || null;
}

// إعادة حساب الشحن بس لو المحافظة اتغيّرت فعلاً. نفس المحافظة = مفيش quote
// جديد هيجي، فلو بدأنا إعادة حساب هيفضل «…» لحد المهلة والملاحظة تتخبّى.
export function governorateReallyChanged(current, next) {
  const after = String(next || "").trim();
  if (!after) return false;
  return String(current || "").trim() !== after;
}

// لو فيه إعادة حساب معلّقة، بنحتفظ بالأساس الأصلي (اللي العميل شافه فعلاً)
// بدل ما نستبدله بسعر مؤقت من وسط الطريق.
export function mergePendingBaseline(pending, from, previousShipping) {
  if (pending) return pending;
  return { from: String(from || ""), previousShipping };
}
