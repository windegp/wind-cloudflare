// ============================================
// 👤 هوية العميل على الجهاز (بدون حسابات)
// ============================================
//
// مفيش حسابات عملاء في الموقع، فبنحفظ آخر رقم/إيميل استُخدم في أوردر
// مكتمل على الجهاز نفسه. الـAPI بيستخدمه للتحقق من وجود أوردر حقيقي
// (كولكشن Orders) قبل ما يرجّع إشعارات «عميل عنده أوردر».
//
// ملاحظات:
//   - بنحفظ فقط عند تأكيد طلب فعلي (صفحة thank-you)، مش عند إضافة للسلة.
//   - الرقم والإيميل بيتحفظوا في localStorage على جهاز العميل نفسه،
//     وبيتبعتوا لسيرفرنا فقط للتحقق.

export const CUSTOMER_IDENTITY_KEY = "wind_customer_v1";

export function saveCustomerIdentity({ phone = "", email = "" } = {}) {
  if (typeof window === "undefined") return;
  const cleanPhone = String(phone || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanPhone && !cleanEmail) return;
  try {
    window.localStorage.setItem(
      CUSTOMER_IDENTITY_KEY,
      JSON.stringify({ phone: cleanPhone, email: cleanEmail, savedAt: Date.now() }),
    );
  } catch {
    // التخزين ممنوع أو ممتلئ: الإشعارات هتشتغل بجمهور «الكل» بس
  }
}

export function readCustomerIdentity() {
  if (typeof window === "undefined") return { phone: "", email: "" };
  try {
    const raw = window.localStorage.getItem(CUSTOMER_IDENTITY_KEY);
    if (!raw) return { phone: "", email: "" };
    const parsed = JSON.parse(raw) || {};
    return {
      phone: typeof parsed.phone === "string" ? parsed.phone : "",
      email: typeof parsed.email === "string" ? parsed.email : "",
    };
  } catch {
    return { phone: "", email: "" };
  }
}
