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

import { serverOrderStore } from "@/lib/serverOrderStore";
import { CUSTOMERS_COLLECTION, ensureCustomerDocument, resolveAccountTarget } from "@/lib/customerAccount";
import { sendNewCustomerAdminEmail } from "@/lib/accountMail";
import { normalizeCustomerSource } from "@/lib/customerSource";
import { readAccountEmails } from "@/lib/accountEmailChange";
import { identityEmail } from "@/lib/accountIdentity";

/**
 * يلاقي مستند العميل الموجود لنفس الشخص قبل أي إنشاء:
 *   1. `resolveAccountTarget` بيقرأ البريد والرقم (بكل صيغه) — ده اللي بيمنع
 *      عميل تاني لما حد دخل الأول من مسار المشتركين بمفتاح الرقم.
 *   2. لو الاسم له سجل أسماء قديمة (تغيير بريد)، بنكتب في المستند القديم
 *      صاحب تاريخ الطلبات بدل ما نفتح صف جديد بلا طلبات.
 * بيرجّع معرّف المستند الموجود، أو "" لو الشخص جديد فعلًا.
 */
async function existingCustomerId({ email, phone, store }) {
  // فشل القراءة مش معناه «شخص جديد»: لو ما قدرناش نتأكد، ما بنعملش مستند
  // (فشل مغلق) عشان ما نكررش العميل. المسار المنادي بيسجل الفشل والدخول بيكمل.
  const target = await resolveAccountTarget({ phone, email, store });
  if (target?.status === "invalid") return "";
  if (target?.status === "existing" && target.id) return target.id;
  if (target?.status === "ambiguous" && Array.isArray(target.ids) && target.ids.length) {
    const own = identityEmail(email);
    const chosen = target.ids.includes(own) ? own : target.ids[0];
    console.error(JSON.stringify({ event: "customer_register", code: "AMBIGUOUS_TARGET", ids: target.ids.length, chosen }));
    return chosen;
  }
  // تأكيد صريح بلا «ابتلاع» أخطاء: `resolveAccountTarget` بيتجاهل فشل بعض
  // القراءات، ولو اعتبرنا الفشل «شخص جديد» هنعمل مستند مكرر. هنا أي خطأ
  // بيطلع للمنادي، والمنادي بيسجله وما بيكتبش حاجة.
  const ownKey = identityEmail(email);
  if (ownKey) {
    const byEmail = await store.get(CUSTOMERS_COLLECTION, ownKey);
    if (byEmail) return ownKey;
  }
  const digits = String(phone || "").replace(/[^0-9]/g, "");
  if (digits) {
    const byPhone = await store.get(CUSTOMERS_COLLECTION, digits);
    if (byPhone) return digits;
  }
  const emails = await readAccountEmails(email, { store }).catch(() => []);
  for (const candidate of emails) {
    if (!candidate || candidate === identityEmail(email)) continue;
    const found = await store.get(CUSTOMERS_COLLECTION, candidate).catch(() => null);
    if (found) return candidate;
  }
  return "";
}

export async function registerNewCustomer({
  email,
  phone = "",
  profile = {},
  source,
  now = Date.now(),
  store = serverOrderStore,
  notify = sendNewCustomerAdminEmail,
} = {}) {
  const signupSource = normalizeCustomerSource(source);
  let result;
  try {
    const documentId = await existingCustomerId({ email, phone, store });
    result = await ensureCustomerDocument({
      email,
      phone,
      profile,
      source: signupSource,
      now,
      store,
      ...(documentId ? { documentId } : {}),
    });
  } catch (error) {
    // أي فشل في تحديد هوية العميل أو في الكتابة: ما بنعملش مستند، وما بنكسرش
    // الدخول. الفشل مغلق عشان ما نولّدش عميل مكرر.
    console.error(JSON.stringify({ event: "customer_register", code: "UNRESOLVED", detail: error?.code || error?.message || "UNEXPECTED" }));
    return { ok: false, created: false, reason: "unresolved", source: signupSource };
  }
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
