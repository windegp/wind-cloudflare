// ============================================
// 🍪 جلسة العميل — كوكي موقّع HMAC
// ============================================
//
// القيمة: "<sessionId>.<issuedAtMs>.<sig>"، والتوقيع HMAC-SHA256 على
// "<sessionId>.<issuedAtMs>" بسرّ ACCOUNT_SESSION_SECRET.
// الخصائص: HttpOnly، Secure، SameSite=Lax، Path=/، عمر 30 يوم.
// مفيش أي بيانات عميل جوه الكوكي — بس معرّف عشوائي؛ الحقيقة في Firestore.

import { timingSafeEqual } from "@/lib/otp";

export const SESSION_COOKIE = "wind_account";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// سماحية فرق ساعة الجهاز: تاريخ إصدار في المستقبل أبعد من كده = كوكي مرفوض.
export const SESSION_CLOCK_SKEW_MS = 60 * 1000;

const encoder = new TextEncoder();

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** معرّف جلسة عشوائي 32 بايت (hex). */
export function newSessionId(getRandomValues = (b) => globalThis.crypto.getRandomValues(b)) {
  const bytes = new Uint8Array(32);
  getRandomValues(bytes);
  return toHex(bytes);
}

async function sign(payload, secret) {
  if (!payload || !secret) return null;
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return toHex(signature);
}

/** يبني قيمة الكوكي الموقّعة. null لو السرّ ناقص. */
export async function buildSessionToken({ sessionId, secret, issuedAt = Date.now() }) {
  if (!sessionId || !secret) return null;
  const payload = `${sessionId}.${issuedAt}`;
  const signature = await sign(payload, secret);
  if (!signature) return null;
  return `${payload}.${signature}`;
}

/** يتحقق من الكوكي. بيرجع { sessionId, issuedAt } أو null. */
export async function verifySessionToken({ token, secret, now = Date.now() }) {
  if (!token || !secret) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  const [sessionId, issuedAtRaw, signature] = parts;
  if (!sessionId || !/^[0-9a-f]{64}$/.test(sessionId)) return null;
  const issuedAt = Number(issuedAtRaw);
  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) return null;
  const expected = await sign(`${sessionId}.${issuedAtRaw}`, secret);
  if (!expected || !timingSafeEqual(expected, signature)) return null;
  if (issuedAt > now + SESSION_CLOCK_SKEW_MS) return null; // تاريخ في المستقبل
  if (now - issuedAt > SESSION_TTL_MS) return null;
  return { sessionId, issuedAt };
}

/** هيدر Set-Cookie للجلسة. */
export async function sessionCookieHeader({ sessionId, secret, issuedAt = Date.now() }) {
  const token = await buildSessionToken({ sessionId, secret, issuedAt });
  if (!token) return null;
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

/** هيدر Set-Cookie لمسح الجلسة. */
export function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/**
 * بصمة قصيرة مستقرة لأي معرّف (HMAC-SHA256 بالسرّ، أول ١٦ hex).
 * تُستخدم مفاتيح حدود فقط: مفتاح KV ما يحتويش رقم هاتف أو أي معرّف خام.
 */
export async function identityFingerprint(value, secret) {
  if (value === undefined || value === null || value === "" || !secret) return null;
  const signature = await sign(`id:${String(value)}`, secret);
  return signature ? signature.slice(0, 16) : null;
}

/** يقرأ معرّف الجلسة من الطلب. */
export async function readSessionFromRequest(request, secret, now = Date.now()) {
  const token = request?.cookies?.get?.(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken({ token, secret, now });
}

/**
 * صلاحية مستند الجلسة المخزّن (مش الكوكي):
 * تاريخ انتهاء رقمي وفي المستقبل، وتاريخ إنشاء مش في المستقبل.
 * أي قيمة ناقصة أو مش رقم = جلسة غير صالحة (fail closed).
 */
export function sessionIsValid(session, now = Date.now()) {
  const expiresAt = Number(session?.data?.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  const createdAt = Number(session?.data?.createdAt);
  if (Number.isFinite(createdAt) && createdAt > now + SESSION_CLOCK_SKEW_MS) return false;
  return true;
}
