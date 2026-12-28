// ============================================
// 🪪 هوية الحساب — مين العميل، وإمتى طلباته القديمة تظهر
// ============================================
//
// القاعدة (مواصفة تبسيط الحساب):
//   الطلبات القديمة تظهر فقط لما الرقم متحقق بالكود **في الجلسة الحالية**،
//   والبريد المربوط بالرقم مطابق للبريد المحفوظ على مستند العميل.
//
// ليه البريد جزء من الشرط: الرقم في مصر بيتعاد تدويره. عميل جديد على رقم قديم
// لازم يبدأ من الصفر — طلبات صاحب الرقم القديم مش بتاعته، ولا حتى بتاريخها.
//
// وليه «البريد المكتوب» ما بيفتحش حاجة لوحده: أي حد يعرف رقم حد ويقدر يكتب
// إيميله. الإثبات إما كود على الرقم، أو توكن جوجل موقّع — والاتنين بيتسجلوا
// هنا كـ`ownerEmail` على ملف الرقم، فالحكم بيتكرر بنفس النتيجة في كل قراءة.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { readCustomerDocumentsByPhone } from "@/lib/accountOrders";
import { PHONE_PROFILES } from "@/lib/accountLink";

export const IDENTITY_STATUS = Object.freeze({
  // الرقم متحقق والبريد مطابق: طلبات الهوية دي تظهر.
  MATCHED: "matched",
  // رقم متحقق، والبريد المربوط مختلف عن المحفوظ: عميل جديد.
  EMAIL_MISMATCH: "email_mismatch",
  // مفيش تحقق بالرقم في الجلسة الحالية: مفيش طلبات، ولا حتى بجوجل.
  PHONE_UNVERIFIED: "phone_unverified",
  // تعذّرت قراءة المستندات: مجهول، مش «جديد».
  UNAVAILABLE: "unavailable",
});

/** تطبيع البريد للمقارنة: حروف صغيرة وبلا مسافات، أو "" لو مش بريد. */
export function identityEmail(value) {
  const clean = String(value ?? "").trim().toLowerCase();
  if (clean.length < 5 || clean.length > 254) return "";
  if (!/^[a-z0-9_.@+-]+$/.test(clean)) return "";
  if (!clean.includes("@") || clean.startsWith("@") || clean.endsWith("@")) return "";
  return clean;
}

/**
 * حكم الهوية. مفيش كتابة هنا — القراءة فقط.
 *
 * `email` هو البريد المربوط بالرقم: إيميل جوجل المؤكد، أو البريد اللي اتكتب في
 * الفورم وقت تأكيد الكود. ولو الجلسة قديمة وبلا بريد، بنقرأ `ownerEmail` من
 * ملف الرقم، ولو الاتنين غايبين بنحتفظ بالسلوك القديم (الرقم المتحقق وحده
 * كافٍ) — عشان العملاء الحاليين ما يتقفلوش في وشهم.
 */
export async function resolveIdentity({
  phone,
  // undefined = جلسة قديمة قبل ربط البريد. "" = تأكيد جديد بلا بريد: لا يفتح شيئًا.
  email,
  phoneVerified = false,
  store = serverOrderStore,
} = {}) {
  const normalized = normalizeAccountPhone(phone);
  if (!phoneVerified || !normalized) {
    return { status: IDENTITY_STATUS.PHONE_UNVERIFIED, showOrders: false, ownerEmail: "", storedEmails: [], docs: [] };
  }

  let profile = null;
  try {
    profile = await store.get(PHONE_PROFILES, normalized);
  } catch (error) {
    return { status: IDENTITY_STATUS.UNAVAILABLE, showOrders: false, ownerEmail: "", storedEmails: [], docs: [], detail: error?.code || "" };
  }
  const legacy = email === undefined;
  const boundEmail = legacy ? identityEmail(profile?.data?.ownerEmail) : identityEmail(email);

  let read;
  try {
    read = await readCustomerDocumentsByPhone(normalized, { store });
  } catch (error) {
    return { status: IDENTITY_STATUS.UNAVAILABLE, showOrders: false, ownerEmail: boundEmail, storedEmails: [], docs: [], detail: error?.code || "" };
  }
  if (!read.complete) {
    return { status: IDENTITY_STATUS.UNAVAILABLE, showOrders: false, ownerEmail: boundEmail, storedEmails: [], docs: [] };
  }

  const storedEmails = [...new Set(read.docs.map((doc) => identityEmail(doc.data?.Email || doc.data?.email)).filter(Boolean))];
  const base = { ownerEmail: boundEmail, storedEmails, docs: read.docs.map((doc) => doc.id) };

  // مفيش بريد محفوظ: مفيش حاجة تناقض الرقم المتحقق.
  if (!storedEmails.length) return { ...base, status: IDENTITY_STATUS.MATCHED, showOrders: true };
  // جلسة/ملف بلا بريد مربوط (عميل قديم): نفس سلوك اليوم، الرقم وحده كافٍ.
  if (!boundEmail && legacy) return { ...base, status: IDENTITY_STATUS.MATCHED, showOrders: true, legacy: true };
  if (storedEmails.includes(boundEmail)) return { ...base, status: IDENTITY_STATUS.MATCHED, showOrders: true };
  return { ...base, status: IDENTITY_STATUS.EMAIL_MISMATCH, showOrders: false };
}

/**
 * هوية جلسة جوجل: التوكن الموقّع من جوجل أثبت الحساب نفسه، فالطلبات المسجَّلة
 * على نفس الـ`sub` بتاعته هي طلباته — بلا حاجة لتأكيد رقم واتساب.
 *
 * وده **مش** استثناء من قاعدة الرقم: أي طلب مربوط برقم (بلا `accountGoogleSub`
 * مطابق) مش داخل هنا أصلًا، لأن القراءة بتفلتر بالـsub وحده. ورقم غير متحقق
 * في الجلسة ما بيفتحش أي طلب رقمه.
 */
export async function resolveGoogleIdentity({ googleSub } = {}) {
  const sub = String(googleSub || "");
  // الجلسة نفسها هي الإثبات: مفيش `sub` = مفيش هوية، ومفيش طلبات.
  if (!/^\d{5,64}$/.test(sub)) {
    return { status: IDENTITY_STATUS.PHONE_UNVERIFIED, showOrders: false, scope: "google", googleSub: "" };
  }
  return { status: IDENTITY_STATUS.MATCHED, showOrders: true, scope: "google", googleSub: sub };
}

/**
 * هوية جلسة بريد متحقَّق: الكود اللي اتبعت على البريد هو الإثبات.
 * الطلبات اللي بتظهر هنا هي المسجَّلة على نفس البريد (`Orders.Email`)، وبس.
 * رقم غير متحقق في الجلسة ما بيفتحش أي طلب رقمه — ولا حتى لو الرقم مكتوب
 * في الملف، لأن الربط بالبريد مش بالرقم.
 */
export async function resolveEmailIdentity({ email, emailVerified = false } = {}) {
  const address = identityEmail(email);
  if (!emailVerified || !address) {
    return { status: IDENTITY_STATUS.PHONE_UNVERIFIED, showOrders: false, scope: "email", ownerEmail: address };
  }
  return { status: IDENTITY_STATUS.MATCHED, showOrders: true, scope: "email", ownerEmail: address };
}

/**
 * تسجيل البريد المربوط بالرقم بعد تحقق ناجح — على ملف الرقم وحده.
 * مش بيمس أي مستند عميل ولا تاريخ حساب، وفشله ما بيفشّلش الدخول.
 */
export async function bindVerifiedIdentity({ phone, email = "", googleSub = "", now = Date.now(), store = serverOrderStore } = {}) {
  const normalized = normalizeAccountPhone(phone);
  if (!normalized) return { bound: false, reason: "invalid_phone" };
  const ownerEmail = identityEmail(email);
  const data = { updatedAt: now };
  if (ownerEmail) data.ownerEmail = ownerEmail;
  if (googleSub) data.googleSub = String(googleSub);
  try {
    const existing = await store.get(PHONE_PROFILES, normalized);
    const write = existing
      ? { collection: PHONE_PROFILES, id: normalized, version: existing.version, merge: true, data }
      : { collection: PHONE_PROFILES, id: normalized, create: true, merge: true, data };
    await store.commit([write]);
    return { bound: true, ownerEmail };
  } catch (error) {
    console.error(JSON.stringify({ event: "account_identity", code: "BIND_FAILED", detail: error?.code || "UNEXPECTED" }));
    return { bound: false, reason: error?.code || "UNEXPECTED" };
  }
}
