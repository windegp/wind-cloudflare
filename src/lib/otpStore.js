// ============================================
// 🗄️ مخزن أكواد التحقق والجلسات
// ============================================
//
// كولكشنين داخليين (موافق عليهم من المالك):
//   WindAccountOtp      — سجل لكل رقم: hash، انتهاء، محاولات، وقت الإرسال، IP.
//   WindAccountSessions — جلسة لكل معرف عشوائي، مع تاريخ انتهاء.
//
// كل القراءات/الكتابات عبر Service Account (serverOrderStore) بنمط CAS نفسه
// المستخدم في كود الـcheckout: قراءة → commit بشرط النسخة (version)،
// أو create لو المستند مش موجود. أي تعارض بيتعاد مرة واحدة وبعدها نفشل بهدوء.
//
// التنظيف: deleteExpired* بتحذف صفوف منتهية على دفعات محدودة، وبتتنادى
// بشكل opportunistic من مسارات الحساب — فمفيش نمو بلا حد.

import { serverOrderStore, OrderStoreError } from "@/lib/serverOrderStore";
import { firestoreAdminDelete } from "@/lib/firestoreAdmin";

export const OTP_COLLECTION = "WindAccountOtp";
export const SESSION_COLLECTION = "WindAccountSessions";

const MAX_CLEANUP_BATCH = 20;

function isConflict(error) {
  return error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT";
}

// ── سجلات الأكواد ─────────────────────────────────────────────

/** قراءة سجل الكود لرقم: { data, version } أو null. */
export async function readOtpRecord(phone, { store = serverOrderStore } = {}) {
  if (!phone) return null;
  return store.get(OTP_COLLECTION, phone);
}

/**
 * كتابة سجل الكود (create أو update بشرط النسخة).
 * true لو اتحفظ، وfalse لو في تعارض (نداء تاني سبقنا).
 */
export async function writeOtpRecord(phone, data, { store = serverOrderStore } = {}) {
  if (!phone) return false;
  const existing = await store.get(OTP_COLLECTION, phone);
  const write = existing
    ? { collection: OTP_COLLECTION, id: phone, version: existing.version, merge: true, data }
    : { collection: OTP_COLLECTION, id: phone, create: true, data };
  try {
    await store.commit([write]);
    return true;
  } catch (error) {
    if (isConflict(error)) return false;
    throw error;
  }
}

/**
 * يزوّد عدد المحاولات **قبل** مقارنة الكود، وبنفس خطوة الـCAS.
 * بيرجع العدد الجديد بعد الحفظ، أو null لو مقدرناش نحفظ (تعارض متكرر) —
 * والنداء لازم يرفض التحقق في الحالة دي (fail closed)، لأن عدّاد
 * ما اتسجلش = محاولات بلا حد.
 */
export async function incrementOtpAttempts(
  phone,
  { now = Date.now(), store = serverOrderStore, maxTries = 3 } = {},
) {
  for (let attempt = 0; attempt < maxTries; attempt += 1) {
    const record = await store.get(OTP_COLLECTION, phone);
    if (!record) return null;
    const current = Number(record.data?.attempts ?? 0);
    if (!Number.isFinite(current) || current < 0) return null;
    const next = current + 1;
    try {
      await store.commit([{
        collection: OTP_COLLECTION,
        id: phone,
        version: record.version,
        merge: true,
        data: { attempts: next, lastAttemptAt: now, lastOutcome: "verify" },
      }]);
      return next;
    } catch (error) {
      if (!isConflict(error)) return null;
    }
  }
  return null;
}

export async function deleteOtpRecord(phone) {
  if (!phone) return;
  await firestoreAdminDelete(OTP_COLLECTION, phone);
}

// ── الجلسات ──────────────────────────────────────────────────

/** إنشاء جلسة. true لو اتحفظت. */
export async function writeSession(sessionId, data, { store = serverOrderStore } = {}) {
  if (!sessionId) return false;
  try {
    await store.commit([{
      collection: SESSION_COLLECTION,
      id: sessionId,
      create: true,
      data,
    }]);
    return true;
  } catch (error) {
    if (isConflict(error)) return false;
    throw error;
  }
}

/** قراءة جلسة: { data, version } أو null. */
export async function readSession(sessionId, { store = serverOrderStore } = {}) {
  if (!sessionId) return null;
  return store.get(SESSION_COLLECTION, sessionId);
}

/** تمديد تاريخ الانتهاء (استخدام نشِط). */
export async function touchSession(sessionId, expiresAt, { store = serverOrderStore } = {}) {
  const record = await readSession(sessionId, { store });
  if (!record) return false;
  try {
    await store.commit([{
      collection: SESSION_COLLECTION,
      id: sessionId,
      version: record.version,
      merge: true,
      data: { expiresAt, lastSeenAt: Date.now() },
    }]);
    return true;
  } catch (error) {
    if (isConflict(error)) return false;
    throw error;
  }
}

export async function deleteSession(sessionId) {
  if (!sessionId) return;
  await firestoreAdminDelete(SESSION_COLLECTION, sessionId);
}

// ── التنظيف ──────────────────────────────────────────────────

/**
 * حذف صفوف منتهية على دفعة محدودة. بيرجع عدد اللي اتحذف.
 * بيفشل بهدوء: التنظيف مش جزء من نجاح الطلب.
 */
export async function deleteExpired(collection, now = Date.now(), { store = serverOrderStore } = {}) {
  try {
    const rows = await store.query(collection, {
      filters: [{ field: "expiresAt", op: "LESS_THAN_OR_EQUAL", value: now }],
      limit: MAX_CLEANUP_BATCH,
    });
    let deleted = 0;
    for (const row of rows) {
      try {
        await firestoreAdminDelete(collection, row.id);
        deleted += 1;
      } catch {
        // صف واحد فشل حذفه مايوقفش الباقي
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}

export function deleteExpiredOtps(now = Date.now(), deps) {
  return deleteExpired(OTP_COLLECTION, now, deps);
}

export function deleteExpiredSessions(now = Date.now(), deps) {
  return deleteExpired(SESSION_COLLECTION, now, deps);
}
