// ============================================
// 🆕 تسجيل عميل جديد — مستند فوري + إشعار مرة واحدة
// ============================================
//
// نقطة واحدة لكل مسارات الدخول (رمز البريد، كلمة المرور، Google، رمز
// الهاتف): تنشئ مستند `Customers` فورًا فيظهر العميل في الأدمن قبل أي
// طلب، وتختم `signup_source`، وترسل إيميل الإشعار للأدمن عند الإنشاء
// الأول فقط — الدخول المتكرر لا يكرر المستند ولا الإيميل.
//
// فشل الإشعار لا يفشل التسجيل ولا الدخول أبدًا.

import { ensureCustomerDocument } from "@/lib/customerAccount";
import { sendNewCustomerAdminEmail } from "@/lib/accountMail";
import { normalizeCustomerSource } from "@/lib/customerSource";

export async function registerNewCustomer({
  email,
  phone = "",
  profile = {},
  source,
  now = Date.now(),
  store,
  notify = sendNewCustomerAdminEmail,
} = {}) {
  const signupSource = normalizeCustomerSource(source);
  const result = await ensureCustomerDocument({
    email,
    phone,
    profile,
    source: signupSource,
    now,
    ...(store ? { store } : {}),
  });
  if (result?.ok && result.created) {
    const name = [profile?.firstName, profile?.lastName]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(" ");
    try {
      await notify({ name, email: result.id, phone, source: signupSource });
    } catch (_) {
      // الإشعار ثانوي: المستند اتعمل، والدخول يكمل.
    }
  }
  return { ...result, source: signupSource };
}
