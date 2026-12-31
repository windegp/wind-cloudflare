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
import { readProfileExtras } from "@/lib/accountProfileExtras";
import { serverOrderStore } from "@/lib/serverOrderStore";

/** الحقول التي يكملها ملف الحساب، بأسماء الحدث نفسها. */
export const PROFILE_EVENT_FIELDS = [
  "email", "phone", "first_name", "last_name", "city", "state", "country", "zip",
];

// المتجر يشحن داخل مصر فقط، وكل محافظات الملف مصرية.
const DEFAULT_COUNTRY = "eg";
const SUB = /^\d{5,64}$/;
const PHONE = /^01[0125]\d{8}$/;

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();
/** للاختبارات. */
export function resetAccountEventCache() { cache.clear(); }

/**
 * { accountId, fields } للمسجّل، أو null للزائر أو عند أي فشل قراءة.
 * `fields` قيم خام تُجزَّأ في المسار ولا تُسجَّل ولا تُخزَّن في المتصفح.
 */
export async function readAccountEventData(request, { store = serverOrderStore } = {}) {
  try {
    const session = await readAccountSession(request);
    // زائر: لا قراءة قاعدة بيانات إطلاقًا.
    if (!session) return null;

    // الجلسة تُفحص في كل حدث؛ قراءة الملف والربط تُحفظ دقائق لتقليل القراءات.
    const cacheKey = `${session.method}:${session.sub || session.phone}`;
    const hit = cache.get(cacheKey);
    if (store === serverOrderStore && hit && hit.expires > Date.now()) return hit.value;

    const profile = await readProfile(session, { store });

    // الرمز البريدي مش في مستند الملف: هو حقل في صف العنوان الافتراضي في دفتر
    // العناوين. قراءة واحدة إضافية على cache miss فقط (النتيجة متخزنة ٥ دقائق
    // مع باقي الحدث)، وفشلها ما يمنعش الحدث — زي أي قراءة تانية هنا.
    const extras = await readProfileExtras(session, { store }).catch(() => null);
    const addresses = Array.isArray(extras?.addresses) ? extras.addresses : [];
    const defaultAddress = addresses.find((row) => row?.isDefault) || addresses[0] || null;
    const postalCode = String(defaultAddress?.postalCode || "");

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

    const value = {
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
        zip: postalCode,
        // مش من PROFILE_EVENT_FIELDS: دول مش حقول حدث، دول مدخلات لحقلي
        // db/ge في Meta، وقواعد إرسالهم في src/lib/metaAgeGender.js.
        birthdate: profile.birthdate,
        gender: profile.gender,
      },
    };
    if (store === serverOrderStore) {
      if (cache.size >= 500) cache.clear();
      cache.set(cacheKey, { value, expires: Date.now() + CACHE_MS });
    }
    return value;
  } catch (_) {
    // فشل قراءة الملف لا يمنع إرسال الحدث.
    return null;
  }
}
