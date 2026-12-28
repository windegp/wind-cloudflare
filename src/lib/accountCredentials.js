// ============================================
// 🔑 حسابات بكلمة مرور — سجل الاعتماد + ملف الحساب
// ============================================
//
// كولكشن واحد للاعتماد: `WindAccountCredentials/{accountId}`، والمعرّف هو
// البريد المطبَّع. الرقم بيوصل للحساب عبر فهرس `WindAccountPhoneIndex/{phone}`
// (رقم واحد ← حساب واحد)، والاتنين بيتكتبوا في commit واحد.
//
// اللي بيتخزن: البريد، الرقم، هاش كلمة المرور (scrypt + ملح)، ووقت تأكيد
// البريد/الرقم. كلمة المرور نفسها ما بتتخزنش ولا بتترجع من أي دالة هنا.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { identityEmail } from "@/lib/accountIdentity";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";
import { hashPassword, verifyPassword } from "@/lib/accountPassword";

export const CREDENTIALS_COLLECTION = "WindAccountCredentials";
export const PHONE_INDEX_COLLECTION = "WindAccountPhoneIndex";
export const PROFILES_COLLECTION = "WindAccountProfiles";

export const credentialId = (email) => identityEmail(email);

export async function readCredential(accountId, { store = serverOrderStore } = {}) {
  const id = credentialId(accountId);
  if (!id) return null;
  return store.get(CREDENTIALS_COLLECTION, id);
}

/** يلاقي الحساب من بريد أو رقم (لو الرقم عليه فهرس). */
export async function findAccountByIdentifier(identifier, { store = serverOrderStore } = {}) {
  const email = identityEmail(identifier);
  if (email) {
    const record = await store.get(CREDENTIALS_COLLECTION, email).catch(() => null);
    return record ? { accountId: email, record } : null;
  }
  const phone = normalizeEgyptMobile(identifier);
  if (!phone) return null;
  const index = await store.get(PHONE_INDEX_COLLECTION, phone).catch(() => null);
  const accountId = credentialId(index?.data?.accountId);
  if (!accountId) return null;
  const record = await store.get(CREDENTIALS_COLLECTION, accountId).catch(() => null);
  return record ? { accountId, record } : null;
}

/**
 * إنشاء حساب جديد. البريد إلزامي (عليه إعادة التعيين)، والرقم اختياري.
 * بيرجّع `{ ok:false, error:"email_registered" }` لو البريد عنده حساب بالفعل —
 * من غير ما يكتب حاجة.
 */
export async function createAccount({ email, phone = "", password, now = Date.now(), store = serverOrderStore } = {}) {
  const accountId = credentialId(email);
  if (!accountId) return { ok: false, error: "invalid_email" };
  const mobile = normalizeEgyptMobile(phone);
  if (phone && !mobile) return { ok: false, error: "invalid_phone" };

  const existing = await store.get(CREDENTIALS_COLLECTION, accountId).catch(() => null);
  if (existing) return { ok: false, error: "email_registered" };

  const passwordRecord = await hashPassword(password);
  const writes = [{
    collection: CREDENTIALS_COLLECTION,
    id: accountId,
    ...(existing ? { version: existing.version } : { create: true }),
    merge: true,
    data: {
      email: accountId,
      ...(mobile ? { phone: mobile } : {}),
      password: passwordRecord,
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  }];
  if (mobile) {
    const index = await store.get(PHONE_INDEX_COLLECTION, mobile).catch(() => null);
    const takenBy = credentialId(index?.data?.accountId);
    if (takenBy && takenBy !== accountId) return { ok: false, error: "phone_registered" };
    writes.push({
      collection: PHONE_INDEX_COLLECTION,
      id: mobile,
      ...(index ? { version: index.version } : { create: true }),
      merge: true,
      data: { accountId, updatedAt: now },
    });
  }
  try {
    await store.commit(writes);
    return { ok: true, accountId };
  } catch (error) {
    if (error?.code === "ORDER_WRITE_CONFLICT") return { ok: false, error: "email_registered" };
    throw error;
  }
}

/** تحقق من كلمة المرور. `{ ok:true, account }` أو `{ ok:false, error }`. */
export async function verifyCredentials({ identifier, password, store = serverOrderStore } = {}) {
  const found = await findAccountByIdentifier(identifier, { store });
  // نفس الرد للحساب غير الموجود وكلمة المرور الغلط: مفيش تسريب لوجود الحساب.
  if (!found) return { ok: false, error: "invalid_credentials" };
  const valid = await verifyPassword(password, found.record?.data?.password);
  if (!valid) return { ok: false, error: "invalid_credentials" };
  const data = found.record.data || {};
  return {
    ok: true,
    account: {
      accountId: found.accountId,
      email: data.email || found.accountId,
      phone: normalizeEgyptMobile(data.phone) || "",
      emailVerified: Boolean(data.emailVerifiedAt),
      phoneVerified: Boolean(data.phoneVerifiedAt),
    },
  };
}

export async function setPassword(accountId, password, { now = Date.now(), store = serverOrderStore } = {}) {
  const id = credentialId(accountId);
  if (!id) return { ok: false, error: "invalid_account" };
  const existing = await store.get(CREDENTIALS_COLLECTION, id).catch(() => null);
  if (!existing) return { ok: false, error: "invalid_account" };
  const passwordRecord = await hashPassword(password);
  await store.commit([{
    collection: CREDENTIALS_COLLECTION,
    id,
    version: existing.version,
    merge: true,
    data: { password: passwordRecord, passwordChangedAt: now, updatedAt: now },
  }]);
  return { ok: true };
}

/** يعلّم البريد/الرقم كمؤكَّد. بيرجع false لو الحساب مش موجود (بلا كتابة). */
export async function markVerified(accountId, kind, { now = Date.now(), store = serverOrderStore } = {}) {
  const id = credentialId(accountId);
  if (!id) return false;
  const existing = await store.get(CREDENTIALS_COLLECTION, id).catch(() => null);
  if (!existing) return false;
  const field = kind === "phone" ? "phoneVerifiedAt" : "emailVerifiedAt";
  await store.commit([{
    collection: CREDENTIALS_COLLECTION, id, version: existing.version, merge: true,
    data: { [field]: existing.data?.[field] || now, updatedAt: now },
  }]);
  return true;
}

// ── ملف الحساب (الاسم/العنوان) ────────────────────────────────────────────
// بيتخزن على `WindAccountProfiles/{accountId}`، وبيتكرر على ملف الرقم
// (`WindAccountPhone`/{phone}) لو فيه رقم — عشان المسارات القديمة اللي بتقرأ
// من ملف الرقم تفضل شغالة بنفس البيانات.

export async function readAccountProfile({ accountId, phone = "", store = serverOrderStore } = {}) {
  const id = credentialId(accountId);
  const saved = id ? (await store.get(PROFILES_COLLECTION, id).catch(() => null))?.data || {} : {};
  const mobile = normalizeEgyptMobile(phone);
  const byPhone = mobile ? (await store.get("WindAccountPhone", mobile).catch(() => null))?.data || {} : {};
  return { ...byPhone, ...saved };
}

export async function saveAccountProfile({ accountId, phone = "", fields = {}, now = Date.now(), store = serverOrderStore } = {}) {
  const id = credentialId(accountId);
  if (!id) return false;
  const existing = await store.get(PROFILES_COLLECTION, id).catch(() => null);
  const writes = [{
    collection: PROFILES_COLLECTION, id,
    ...(existing ? { version: existing.version } : { create: true }),
    merge: true,
    data: { ...fields, updatedAt: now },
  }];
  const mobile = normalizeEgyptMobile(phone);
  if (mobile) {
    const phoneDoc = await store.get("WindAccountPhone", mobile).catch(() => null);
    writes.push({
      collection: "WindAccountPhone", id: mobile,
      ...(phoneDoc ? { version: phoneDoc.version } : { create: true }),
      merge: true,
      data: { ...fields, phone: mobile, email: id, updatedAt: now },
    });
  }
  await store.commit(writes);
  return true;
}
