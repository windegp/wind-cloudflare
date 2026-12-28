// ============================================
// ⏱️ حدود إرسال أكواد البريد
// ============================================
//
// أربع حدود، كلها مقصودة:
//   ١. إعادة الإرسال لنفس البريد: ٦٠ ثانية بين كل طلب وطلب.
//   ٢. البريد الواحد: ٥ أكواد في الساعة.
//   ٣. الـIP الواحد: ١٥ كود في الساعة (بيتشارك فيه أكتر من عميل خلف شبكة واحدة).
//   ٤. سقف يومي لكل الموقع: ٣٠٠ كود (حماية للتكلفة لو حصل إساءة).
//
// العدّادات على Firestore (كولكشن `WindAccountEmailCodeCounters`) وزيادتها
// ذرّية بـFieldTransform. مفاتيحها بصمات HMAC للبريد والـIP، مش القيم الخام.
// ده غير حد الـIP العام في `enforceRateLimit` (KV) اللي بيتنادى قبلها.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { identityFingerprint } from "@/lib/customerSession";

export const EMAIL_CODE_COUNTER_COLLECTION = "WindAccountEmailCodeCounters";

export const EMAIL_CODE_LIMITS = Object.freeze({
  RESEND_SECONDS: 60,
  ADDRESS_PER_HOUR: 5,
  IP_PER_HOUR: 15,
  DAILY_SEND_CEILING: 300,
});

export function dailyCeiling(env = process.env) {
  const raw = Number(env?.ACCOUNT_EMAIL_CODE_DAILY_CEILING);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : EMAIL_CODE_LIMITS.DAILY_SEND_CEILING;
}

export function hourKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 13).replace(/[-:T]/g, "");
}

export function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function idPart(value) {
  return String(value ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 64);
}

export function addressCounterId(fingerprint, now = Date.now()) {
  return `addr_${idPart(fingerprint)}_${hourKey(now)}`;
}

export function ipCounterId(fingerprint, now = Date.now()) {
  return `ip_${idPart(fingerprint)}_${hourKey(now)}`;
}

export function dayCounterId(now = Date.now()) {
  return `day_${dayKey(now)}`;
}

export async function readCounter(id, { store = serverOrderStore } = {}) {
  const record = await store.get(EMAIL_CODE_COUNTER_COLLECTION, id);
  return Number(record?.data?.count || 0);
}

/** زيادة ذرّية بمقدار ١ ثم قراءة القيمة الجديدة. */
export async function bumpCounter(id, { store = serverOrderStore } = {}) {
  await store.commit([{
    collection: EMAIL_CODE_COUNTER_COLLECTION,
    id,
    transform: [{ fieldPath: "count", increment: 1 }],
  }]);
  return readCounter(id, { store });
}

/**
 * هل نسمح بطلب كود جديد دلوقتي؟
 * بيرجع { ok: true } أو { ok: false, reason, retryAfterSeconds? }.
 * reasons: resend_wait | address_hourly | ip_hourly | daily_ceiling
 */
export async function checkEmailCodeAllowed({
  address,
  ip,
  lastSentAt = null,
  now = Date.now(),
  env = process.env,
  secret = "",
  store = serverOrderStore,
} = {}) {
  if (lastSentAt && Number.isFinite(Number(lastSentAt))) {
    const elapsed = now - Number(lastSentAt);
    const waitMs = EMAIL_CODE_LIMITS.RESEND_SECONDS * 1000;
    if (elapsed >= 0 && elapsed < waitMs) {
      return { ok: false, reason: "resend_wait", retryAfterSeconds: Math.max(1, Math.ceil((waitMs - elapsed) / 1000)) };
    }
  }
  if (address) {
    const fingerprint = await identityFingerprint(address, secret);
    if (fingerprint) {
      const count = await readCounter(addressCounterId(fingerprint, now), { store });
      if (count >= EMAIL_CODE_LIMITS.ADDRESS_PER_HOUR) return { ok: false, reason: "address_hourly" };
    }
  }
  if (ip) {
    const fingerprint = await identityFingerprint(ip, secret);
    if (fingerprint) {
      const count = await readCounter(ipCounterId(fingerprint, now), { store });
      if (count >= EMAIL_CODE_LIMITS.IP_PER_HOUR) return { ok: false, reason: "ip_hourly" };
    }
  }
  const daily = await readCounter(dayCounterId(now), { store });
  if (daily >= dailyCeiling(env)) return { ok: false, reason: "daily_ceiling" };
  return { ok: true };
}

/** يسجّل إرسالًا ناجحًا على العدّادات التلاتة. بيرجع العدد اليومي الجديد. */
export async function recordEmailCodeSend({
  address,
  ip,
  now = Date.now(),
  secret = "",
  store = serverOrderStore,
} = {}) {
  if (address) {
    const fingerprint = await identityFingerprint(address, secret);
    if (fingerprint) await bumpCounter(addressCounterId(fingerprint, now), { store });
  }
  if (ip) {
    const fingerprint = await identityFingerprint(ip, secret);
    if (fingerprint) await bumpCounter(ipCounterId(fingerprint, now), { store });
  }
  return bumpCounter(dayCounterId(now), { store });
}

/** المحاولات الباقية على سجل واحد. */
export function attemptsRemaining(attempts, max = 5) {
  const used = Number(attempts || 0);
  return Math.max(0, max - used);
}
