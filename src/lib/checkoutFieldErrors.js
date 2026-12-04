// أخطاء حقول صفحة الدفع: أول حقل ناقص بترتيبه في الصفحة، ورسالة قصيرة
// تحت كل حقل. بتتحسب في المتصفح للعرض بس، والسيرفر هو اللي بيتحقق فعليًا.

export const CHECKOUT_FIELD_ORDER = ["email", "firstName", "address", "city", "governorate", "phone"];

export const CHECKOUT_FIELD_MESSAGES = {
  email: "من فضلك أدخل بريدك الإلكتروني",
  firstName: "من فضلك أدخل اسمك",
  address: "من فضلك أدخل العنوان بالتفصيل",
  city: "اختر المنطقة أو اكتبها",
  governorate: "اختر المحافظة",
  phone: "من فضلك أدخل رقم موبايل صحيح من 11 رقم",
};

export function getCheckoutFieldErrors(formData = {}) {
  const errors = {};
  if (!String(formData.email || "").trim()) errors.email = true;
  if (!String(formData.firstName || "").trim()) errors.firstName = true;
  if (!String(formData.address || "").trim()) errors.address = true;
  if (!String(formData.city || "").trim()) errors.city = true;
  if (!String(formData.governorate || "").trim()) errors.governorate = true;
  if (String(formData.phone || "").trim().length < 11) errors.phone = true;
  const first = CHECKOUT_FIELD_ORDER.find((field) => errors[field]) || null;
  return { errors, first };
}

// بيمرّر الصفحة للحقل ويركّز عليه من غير قفزة مفاجئة.
export function focusCheckoutField(form, name) {
  if (!form || !name) return false;
  const el = form.elements?.namedItem?.(name);
  if (!el || typeof el.focus !== "function") return false;
  try {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch {
    el.scrollIntoView?.();
  }
  el.focus({ preventScroll: true });
  return true;
}
