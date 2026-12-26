// بيانات المسجّل لأحداث التتبع (Meta CAPI) — على السيرفر وحده.
//
// تُقرأ من ملف الحساب بعد التحقق من كوكي الجلسة، وتكمل الناقص في الحدث فقط:
// ما يرسله المتصفح (بيانات الشحن في Purchase مثلًا) له الأولوية دائمًا.
// الزائر بلا جلسة صالحة لا يُقرأ له أي مستند، وفشل القراءة لا يمنع إرسال الحدث.
//
// الربط (WindAccountPhone.googleSub / WindAccountGoogle.verifiedPhone) يُقرأ
// مباشرة هنا بلا اعتماد على أي وحدة أخرى، حتى تبقى هذه المرحلة مستقلة:
// غياب الحقل يعني ببساطة حسابًا غير مربوط، ولا يتغير شيء.
import { readAccountSession, readProfile, GOOGLE_PROFILES, PHONE_PROFILES } from "@/lib/googleProfile";
import { serverOrderStore } from "@/lib/serverOrderStore";

/** الحقول التي يكملها ملف الحساب، بأسماء الحدث نفسها. */
export const PROFILE_EVENT_FIELDS = [
  "email", "phone", "first_name", "last_name", "city", "state", "country",
];

// المتجر يشحن داخل مصر فقط، وكل محافظات الملف مصرية.
const DEFAULT_COUNTRY = "eg";
const SUB = /^\d{5,64}$/;
const PHONE = /^01[0125]\d{8}$/;

/**
 * { accountId, fields } للمسجّل، أو null للزائر أو عند أي فشل قراءة.
 * `fields` قيم خام تُجزَّأ في المسار ولا تُسجَّل ولا تُخزَّن في المتصفح.
 */
export async function readAccountEventData(request, { store = serverOrderStore } = {}) {
  try {
    const session = await readAccountSession(request);
    // زائر: لا قراءة قاعدة بيانات إطلاقًا.
    if (!session) return null;

    const profile = await readProfile(session, { store });

    let verifiedPhone = "";
    let linkedSub = "";
    if (session.method === "phone") {
      verifiedPhone = PHONE.test(String(session.phone || "")) ? session.phone : "";
      const doc = await store.get(PHONE_PROFILES, session.phone);
      const sub = String(doc?.data?.googleSub || "");
      if (SUB.test(sub)) linkedSub = sub;
    } else {
      const doc = await store.get(GOOGLE_PROFILES, session.sub);
      const phone = String(doc?.data?.verifiedPhone || "");
      if (PHONE.test(phone)) verifiedPhone = phone;
    }

    // معرّف ثابت: الـsub (لا يتغير بتغيّر طريقة الدخول بعد الربط)، وإلا الرقم.
    const accountId = (session.method === "google" ? session.sub : linkedSub) || session.phone;
    if (!accountId) return null;

    return {
      accountId: String(accountId),
      fields: {
        email: profile.email,
        // الرقم المؤكد أولًا، ثم رقم التواصل المكتوب في الملف.
        phone: verifiedPhone || profile.phone,
        first_name: profile.firstName,
        last_name: profile.lastName,
        city: profile.city,
        state: profile.governorate,
        country: DEFAULT_COUNTRY,
      },
    };
  } catch (_) {
    // فشل قراءة الملف لا يمنع إرسال الحدث.
    return null;
  }
}
