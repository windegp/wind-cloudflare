// ============================================
// 🗄️ مخزن أكواد دخول البريد
// ============================================
//
// كولكشن واحد: `WindAccountEmailCodes`، مستند لكل بريد (معرّفه HMAC للبريد).
// كل قراءة/كتابة عبر Service Account بنفس نمط CAS المستخدم في أكواد واتساب:
// قراءة → commit بشرط النسخة، أو create لو المستند مش موجود.
// السجل بيُمسح بعد نجاح التحقق (كود أحادي الاستخدام) أو بعد انتهاء صلاحيته.

import { serverOrderStore, OrderStoreError } from "@/lib/serverOrderStore";
import { firestoreAdminDelete } from "@/lib/firestoreAdmin";
import { emailCodeDocId } from "@/lib/emailCode";

export const EMAIL_CODE_COLLECTION = "WindAccountEmailCodes";

const MAX_CLEANUP_BATCH = 20;

function isConflict(error) {
  return error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT";
}

/** قراءة سجل الكود لبريد: { id, data, version } أو null. */
export async function readEmailCodeRecord({ email, secret, store = serverOrderStore } = {}) {
  const id = await emailCodeDocId({ email, secret });
  if (!id) return null;
  const record = await store.get(EMAIL_CODE_COLLECTION, id);
  return record ? { ...record, id } : null;
}

/** كتابة السجل (create أو update بشرط النسخة). true لو اتحفظ. */
export async function writeEmailCodeRecord({ email, secret, data, store = serverOrderStore } = {}) {
  const id = await emailCodeDocId({ email, secret });
  if (!id || !data) return false;
  const existing = await store.get(EMAIL_CODE_COLLECTION, id);
  const write = existing
    ? { collection: EMAIL_CODE_COLLECTION, id, version: existing.version, merge: true, data }
    : { collection: EMAIL_CODE_COLLECTION, id, create: true, data };
  try {
    await store.commit([write]);
    return true;
  } catch (error) {
    if (isConflict(error)) return false;
    throw error;
  }
}

/**
 * يزوّد عدد المحاولات **قبل** مقارنة الكود.
 * بيرجع العدد الجديد، أو null لو مقدرناش نحفظ — والنداء لازم يرفض (fail closed).
 */
export async function incrementEmailCodeAttempts({ email, secret, now = Date.now(), store = serverOrderStore, maxTries = 3 } = {}) {
  const id = await emailCodeDocId({ email, secret });
  if (!id) return null;
  for (let attempt = 0; attempt < maxTries; attempt += 1) {
    const record = await store.get(EMAIL_CODE_COLLECTION, id);
    if (!record) return null;
    const current = Number(record.data?.attempts ?? 0);
    if (!Number.isFinite(current) || current < 0) return null;
    const next = current + 1;
    try {
      await store.commit([{
        collection: EMAIL_CODE_COLLECTION,
        id,
        version: record.version,
        merge: true,
        data: { attempts: next, lastAttemptAt: now, lastOutcome: "verify" },
      }]);
      return next;
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }
  return null;
}

/** حذف السجل (بعد النجاح أو عند فشل الإرسال). */
export async function deleteEmailCodeRecord({ email, secret, store = serverOrderStore } = {}) {
  const id = await emailCodeDocId({ email, secret });
  if (!id) return false;
  try {
    await firestoreAdminDelete(EMAIL_CODE_COLLECTION, id);
    return true;
  } catch {
    return false;
  }
}

/** تنظيف السجلات المنتهية على دفعة محدودة. بيفشل بهدوء. */
export async function deleteExpiredEmailCodes(now = Date.now(), { store = serverOrderStore } = {}) {
  try {
    const rows = await store.query(EMAIL_CODE_COLLECTION, {
      filters: [{ field: "expiresAt", op: "LESS_THAN_OR_EQUAL", value: now }],
      limit: MAX_CLEANUP_BATCH,
    });
    let deleted = 0;
    for (const row of rows) {
      try {
        await firestoreAdminDelete(EMAIL_CODE_COLLECTION, row.id);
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
