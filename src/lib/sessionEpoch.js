// ============================================
// 🔢 إصدار جلسات الحساب
// ============================================
//
// رقم على مستند هوية الحساب (`WindAccountPhone/<phone>` أو
// `WindAccountGoogle/<sub>`). كل جلسة تُختم بالرقم الموجود وقت إنشائها،
// والقراءة بترفض أي جلسة رقمها مختلف.
//
// القواعد:
//   • الحقل **غائب** (undefined) = 0. فكل الجلسات القديمة تفضل صالحة،
//     ومفيش هجرة ولا كتابة على بيانات موجودة.
//   • الحقل **موجود** ومش `number` صحيح — بما في ذلك `null` والنص "0" = تالف
//     → الجلسة مرفوضة، وإنشاء جلسة جديدة يفشل، والإبطال يرفض.
//   • الإبطال = زيادة الرقم على هوية الجلسة وهوية الربط في **commit واحد**
//     (Firestore documents:commit ذرّي) مع precondition `updateTime` لكل
//     مستند مقروء، فلا توجد حالة جزئية ولا إبطال لهوية ربط قديمة.
//
// أسماء المجموعات مكرّرة هنا بنصّها (مش مستوردة من `googleProfile`) عشان
// ما يحصلش import cycle: `googleProfile` بيستورد `readSession` من `otpStore`.

import { serverOrderStore, OrderStoreError } from "@/lib/serverOrderStore";

export const PHONE_IDENTITY_COLLECTION = "WindAccountPhone";
export const GOOGLE_IDENTITY_COLLECTION = "WindAccountGoogle";
// حساب البريد: هوية مستقلة، مستند واحد لكل بريد مطبَّع. الرقم مش جزء منها،
// لأن الدخول بالبريد ما بيثبتش أي رقم.
export const EMAIL_IDENTITY_COLLECTION = "WindAccountEmail";
export const SESSION_EPOCH_FIELD = "sessionsEpoch";
const PHONE_LINK_FIELD = "googleSub";
const GOOGLE_LINK_FIELD = "verifiedPhone";

/**
 * قراءة الإصدار: { state, value }.
 *   absent  → الحقل غائب تمامًا (value = 0)
 *   valid   → رقم صحيح >= 0
 *   invalid → موجود لكن مش رقم صحيح (null، نص، كسر، سالب) — value = null
 */
export function readEpoch(record) {
  const data = record?.data || {};
  if (!Object.hasOwn(data, SESSION_EPOCH_FIELD) || data[SESSION_EPOCH_FIELD] === undefined) {
    return { state: "absent", value: 0 };
  }
  const raw = data[SESSION_EPOCH_FIELD];
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) return { state: "invalid", value: null };
  return { state: "valid", value: raw };
}

/** هوية صاحب الجلسة من بياناتها: الرقم أولًا، ثم الـsub، ثم بريد متحقَّق. */
export function identityOf(record) {
  const phone = String(record?.data?.phone || "");
  if (phone) return { collection: PHONE_IDENTITY_COLLECTION, id: phone };
  const sub = String(record?.data?.googleSub || "");
  if (sub) return { collection: GOOGLE_IDENTITY_COLLECTION, id: sub };
  // جلسة بريد: الهوية بريدها المطبَّع، وبس لو الجلسة نفسها بتقول إنها جلسة بريد
  // (مش أي جلسة فيها بريد كبيان). كده «تسجيل الخروج من كل الأجهزة» بيشتغل
  // على حساب البريد بنفس آلية الإصدار، بلا كتابة على أي مستند تاني.
  if (record?.data?.method === "email") {
    const email = String(record.data.email || "").trim().toLowerCase();
    if (email) return { collection: EMAIL_IDENTITY_COLLECTION, id: email };
  }
  return null;
}

/** قراءة مستند هوية مع نسخته (updateTime) — النسخة هي precondition الكتابة. */
async function readIdentity(identity, store) {
  const doc = await store.get(identity.collection, identity.id);
  return { ...identity, version: doc?.version || null, epoch: readEpoch(doc), data: doc?.data || {} };
}

/** إصدار الهوية الحالي: رقم، أو null لو الحقل تالف أو الجلسة بلا هوية. */
export async function currentEpoch(identity, { store = serverOrderStore } = {}) {
  if (!identity?.collection || !identity.id) return null;
  const doc = await readIdentity(identity, store);
  return doc.epoch.state === "invalid" ? null : doc.epoch.value;
}

/** ختم جلسة جديدة بإصدار هويتها. null = ما ينفعش تُنشأ جلسة (هوية تالفة). */
export async function stampEpochForSession(data, { store = serverOrderStore } = {}) {
  const identity = identityOf({ data });
  if (!identity) return null;
  return currentEpoch(identity, { store });
}

/** هل الجلسة تحمل نفس إصدار هويتها الحالي؟ */
export async function sessionEpochMatches(record, { store = serverOrderStore } = {}) {
  const identity = identityOf(record);
  if (!identity) return false;
  const session = readEpoch(record);
  if (session.state === "invalid") return false;
  const current = await currentEpoch(identity, { store });
  if (current === null) return false;
  return session.value === current;
}

/**
 * خطة الإبطال: هوية الجلسة + هوية الربط، مع نسخة كل مستند **من نفس القراءة**.
 * النسخة هي اللي بتمنع إبطال هوية ربط قديمة لو الربط اتغيّر بعد القراءة.
 */
export async function planRevocation(record, { store = serverOrderStore } = {}) {
  const identity = identityOf(record);
  if (!identity) return [];
  const own = await readIdentity(identity, store);
  if (own.epoch.state === "invalid") throw new OrderStoreError("SESSION_EPOCH_INVALID", 409);
  const plan = [own];
  const linkField = identity.collection === PHONE_IDENTITY_COLLECTION ? PHONE_LINK_FIELD : GOOGLE_LINK_FIELD;
  const linkedId = String(own.data?.[linkField] || "").trim();
  if (linkedId) {
    const linkedIdentity = identity.collection === PHONE_IDENTITY_COLLECTION
      ? { collection: GOOGLE_IDENTITY_COLLECTION, id: linkedId }
      : { collection: PHONE_IDENTITY_COLLECTION, id: linkedId };
    const linked = await readIdentity(linkedIdentity, store);
    if (linked.epoch.state === "invalid") throw new OrderStoreError("SESSION_EPOCH_INVALID", 409);
    plan.push(linked);
  }
  return plan;
}

/**
 * إبطال: يبني الخطة ويكتب كل الهويات في commit واحد مع precondition النسخة.
 * تعارض (تغيّر الربط أو الإصدار بين القراءة والكتابة) = إعادة بناء الخطة
 * والمحاولة مرة واحدة، وبعدها خطأ 503 صريح. أي فشل آخر = ولا هوية اتغيّرت.
 */
export async function revokeSessions(record, { store = serverOrderStore, now = Date.now() } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const plan = await planRevocation(record, { store });
    if (!plan.length) throw new OrderStoreError("INVALID_IDENTITY", 400);
    const writes = plan.map(({ collection, id, version, epoch }) => (version
      ? { collection, id, version, merge: true, data: { [SESSION_EPOCH_FIELD]: epoch.value + 1, sessionsRevokedAt: now } }
      : { collection, id, create: true, data: { [SESSION_EPOCH_FIELD]: epoch.value + 1, sessionsRevokedAt: now } }));
    try {
      await store.commit(writes);
      return plan.map(({ epoch }) => epoch.value + 1);
    } catch (error) {
      if (error?.code !== "ORDER_WRITE_CONFLICT") throw error;
    }
  }
  throw new OrderStoreError("SESSION_EPOCH_CONFLICT", 503);
}
