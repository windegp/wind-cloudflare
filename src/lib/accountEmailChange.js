// ============================================
// ✉️ تغيير بريد الحساب — نقل الهوية مرة واحدة
// ============================================
//
// الترتيب ثابت: **نتحقق من البريد الجديد الأول** (كود ٦ أرقام يتبعت له)،
// وبعد التحقق بس بننقل مستندات الهوية. مفيش نقل قبل إثبات إن صاحب الحساب
// بيملك البريد الجديد.
//
// النقل بيحصل في commit واحد (كل الكتابات مع بعض أو ولا حاجة):
//   • مستند الاعتماد (الحسابات بكلمة مرور) من البريد القديم للجديد.
//   • ملف الحساب في `WindAccountProfiles` لو موجود.
//   • إضافات الملف (العناوين والتفضيلات) عشان ما تضيعش مع النقل.
//   • فهرس الرقم لو كان بيشاور على البريد القديم.
//   • سجل أسماء قديمة `WindAccountEmailAliases/{new}` = [الجديد، القديم، ...]
//
// **الطلبات القديمة بتفضل مربوطة بالحساب** لأن البحث في الطلبات بيقرأ
// الأسماء القديمة من السجل ده (`readAccountEmails`) — مفيش تعديل على مستندات
// الطلبات نفسها.
//
// الجلسة: **بتتقفل بعد التغيير** (إبطال كل الجلسات + مسح الكوكي). السبب إن
// الجلسة مربوطة بالهوية القديمة في كل قراءة بعد كده (الملف، الاعتماد،
// ملكية الطلبات)؛ إعادة توجيه جلسة قايمة لهوية جديدة من غير تحقق جديد هي
// بالظبط تغيير هوية صامت. الدخول تاني بالبريد الجديد وكوده هو الطريق الوحيد
// اللي بيثبت إن التحقق حصل.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { CREDENTIALS_COLLECTION, PHONE_INDEX_COLLECTION, PROFILES_COLLECTION, credentialId } from "@/lib/accountCredentials";
import { EXTRAS_COLLECTION } from "@/lib/accountProfileExtras";
import { normalizeCodeEmail } from "@/lib/emailCode";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";

export const EMAIL_ALIASES_COLLECTION = "WindAccountEmailAliases";

/**
 * جلسة صالحة ببريد، لأي طريقة دخول. `readAccountSession` في googleProfile
 * ما بتعرفش جلسات «email» (دخول الكود)، فبنقرأ السجل هنا مباشرة.
 * جلسة جوجل بترجع google: true — بريدها ملك جوجل ومش بيتغيّر من عندنا.
 */
export async function readEmailSession(request) {
  try {
    const parsed = await verifySessionToken({
      token: request?.cookies?.get?.(SESSION_COOKIE)?.value,
      secret: process.env.ACCOUNT_SESSION_SECRET,
    });
    const record = parsed && await readSession(parsed.sessionId);
    if (!record || !sessionIsValid(record, Date.now())) return null;
    const data = record.data || {};
    const email = String(data.email || "").trim().toLowerCase();
    if (!email) return null;
    return {
      email,
      phone: String(data.phone || "").replace(/[^0-9]/g, ""),
      google: Boolean(data.googleSub),
      method: String(data.method || (data.googleSub ? "google" : "")),
      sessionId: parsed.sessionId,
      record,
    };
  } catch (_) {
    return null;
  }
}

/** كل الأسماء اللي بيُقرأ بيها الحساب: الحالي ثم القديمة. */
export async function readAccountEmails(email, { store = serverOrderStore } = {}) {
  const current = credentialId(email);
  if (!current) return [];
  const record = await store.get(EMAIL_ALIASES_COLLECTION, current).catch(() => null);
  const previous = Array.isArray(record?.data?.emails) ? record.data.emails : [];
  const out = [current];
  for (const value of previous) {
    const clean = credentialId(value);
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

/** البريد متاح؟ مفيش اعتماد ولا ملف ولا سجل أسماء بنفس الاسم. */
export async function isEmailFree(email, { store = serverOrderStore } = {}) {
  const id = credentialId(email);
  if (!id) return false;
  const [credential, profile, aliases] = await Promise.all([
    store.get(CREDENTIALS_COLLECTION, id).catch(() => null),
    store.get(PROFILES_COLLECTION, id).catch(() => null),
    store.get(EMAIL_ALIASES_COLLECTION, id).catch(() => null),
  ]);
  return !credential && !profile && !aliases;
}

/**
 * تنفيذ التغيير بعد التحقق. بيرجّع { ok:true, emails } أو { ok:false, error }.
 * مفيش أي كتابة لو التحقق من التوفر فشل أو لو البريدين متساويين.
 */
export async function applyEmailChange({ fromEmail, toEmail, phone = "", now = Date.now(), store = serverOrderStore } = {}) {
  const fromId = credentialId(fromEmail);
  const toId = credentialId(toEmail);
  if (!fromId) return { ok: false, error: "invalid_email" };
  if (!toId || normalizeCodeEmail(toEmail) !== toId) return { ok: false, error: "invalid_email" };
  if (fromId === toId) return { ok: false, error: "same_email" };
  if (!(await isEmailFree(toId, { store }))) return { ok: false, error: "email_in_use" };

  const emails = await readAccountEmails(fromId, { store });
  const writes = [];

  const credential = await store.get(CREDENTIALS_COLLECTION, fromId).catch(() => null);
  if (credential) {
    writes.push({
      collection: CREDENTIALS_COLLECTION,
      id: toId,
      create: true,
      data: { ...credential.data, email: toId, previousEmails: emails.filter((value) => value !== toId), updatedAt: now },
    });
    writes.push({ collection: CREDENTIALS_COLLECTION, id: fromId, version: credential.version, delete: true });
  }

  const profile = await store.get(PROFILES_COLLECTION, fromId).catch(() => null);
  if (profile) {
    writes.push({ collection: PROFILES_COLLECTION, id: toId, create: true, data: { ...profile.data, email: toId, updatedAt: now } });
    writes.push({ collection: PROFILES_COLLECTION, id: fromId, version: profile.version, delete: true });
  }

  const extras = await store.get(EXTRAS_COLLECTION, fromId).catch(() => null);
  if (extras) {
    writes.push({ collection: EXTRAS_COLLECTION, id: toId, create: true, data: { ...extras.data, updatedAt: now } });
    writes.push({ collection: EXTRAS_COLLECTION, id: fromId, version: extras.version, delete: true });
  }

  const mobile = String(phone || credential?.data?.phone || "").replace(/\D/g, "");
  if (mobile) {
    const index = await store.get(PHONE_INDEX_COLLECTION, mobile).catch(() => null);
    if (index && credentialId(index.data?.accountId) === fromId) {
      writes.push({ collection: PHONE_INDEX_COLLECTION, id: mobile, version: index.version, merge: true, data: { accountId: toId, updatedAt: now } });
    }
  }

  const aliasRecord = await store.get(EMAIL_ALIASES_COLLECTION, toId).catch(() => null);
  writes.push({
    collection: EMAIL_ALIASES_COLLECTION,
    id: toId,
    ...(aliasRecord ? { version: aliasRecord.version, merge: true } : { create: true }),
    data: { emails: [toId, ...emails.filter((value) => value !== toId)], updatedAt: now },
  });

  try {
    await store.commit(writes);
  } catch (error) {
    if (error?.code === "ORDER_WRITE_CONFLICT") return { ok: false, error: "email_in_use" };
    throw error;
  }
  return { ok: true, emails: [toId, ...emails] };
}
