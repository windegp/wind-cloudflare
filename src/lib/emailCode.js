// ============================================
// 🔢 كود دخول البريد — توليد وتخزين مُهشَّر
// ============================================
//
// قواعد ثابتة:
//   - الكود ٦ أرقام من crypto.getRandomValues، بتوزيع متساوٍ (rejection sampling).
//   - ما بيتخزّنش صريحًا أبدًا: HMAC-SHA256 على "<البريد>:<الكود>" بسرّ السيرفر.
//   - المقارنة ثابتة الوقت.
//   - عمره ١٠ دقايق، ومحاولات محدودة، وإعادة إرسال بفاصل.
//   - الموديول ما بيسجّلش لوج ولا بيرجّع الكود لأي حد.
//
// السرّ: EMAIL_CODE_SECRET لو موجود، وإلا ACCOUNT_SESSION_SECRET (موجود أصلًا
// لتوقيع الجلسات) — فالخاصية تشتغل من غير مفتاح بيئة جديد.

export const EMAIL_CODE_LENGTH = 6;
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const EMAIL_CODE_RESEND_SECONDS = 60;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const UNIFORM_RANGE = 4294967296; // 2^32
const MAX_CODE = 10 ** EMAIL_CODE_LENGTH;

const encoder = new TextEncoder();

function defaultRandom(buf) {
  return globalThis.crypto.getRandomValues(buf);
}

/** سرّ التهشير: مفتاح مخصّص لو موجود، وإلا سرّ الجلسة. */
export function emailCodeSecret(env = process.env) {
  const dedicated = String(env?.EMAIL_CODE_SECRET ?? "").trim();
  if (dedicated) return dedicated;
  return String(env?.ACCOUNT_SESSION_SECRET ?? "").trim();
}

/**
 * بريد صالح للكود: مطبَّع (lowercase + trim) وبلا مسافات وبلا أكشنات.
 * بيرجع "" لو مش بريد — والنداء لازم يرفض الطلب في الحالة دي.
 */
export function normalizeCodeEmail(value) {
  const clean = String(value ?? "").trim().toLowerCase();
  if (clean.length < 5 || clean.length > 254) return "";
  if (/\s/.test(clean)) return "";
  const parts = clean.split("@");
  if (parts.length !== 2) return "";
  const [local, domain] = parts;
  if (!local || !domain || !domain.includes(".")) return "";
  if (!/^[a-z0-9._%+-]+$/.test(local)) return "";
  if (!/^[a-z0-9.-]+$/.test(domain)) return "";
  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return "";
  return clean;
}

/** كود من ٦ أرقام بنص، مع صفر بادئ لو لزم. توزيع متساوٍ. */
export function generateEmailCode(getRandomValues = defaultRandom) {
  const limit = Math.floor(UNIFORM_RANGE / MAX_CODE) * MAX_CODE;
  const buf = new Uint32Array(1);
  for (let i = 0; i < 64; i += 1) {
    getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % MAX_CODE).padStart(EMAIL_CODE_LENGTH, "0");
  }
  // احتماله 1 في 2^32 تقريبًا: نرفض بدل ما نرجّع كود بانحياز.
  return null;
}

/** أرقام فقط، مع تحويل الأرقام العربية، وبس لو الطول صح. */
export function normalizeEmailCode(input) {
  const western = String(input ?? "")
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[^0-9]/g, "");
  return western.length === EMAIL_CODE_LENGTH ? western : "";
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sign(message, secret) {
  if (!message || !secret) return null;
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(signature);
}

/**
 * HMAC للكود: المفتاح سرّ السيرفر، والرسالة "<بريد مطبَّع>:<كود>".
 * الكود مربوط بالبريد: نفس الكود على بريد تاني بيدي hash مختلف.
 * بيرجع null لو السرّ أو البريد أو الكود ناقص — والنداء لازم يفشل مقفول.
 */
export async function hashEmailCode({ code, email, secret }) {
  const normalized = normalizeEmailCode(code);
  const address = normalizeCodeEmail(email);
  if (!normalized || !address || !secret) return null;
  return sign(`${address}:${normalized}`, secret);
}

/**
 * معرّف مستند سجل الكود: HMAC للبريد المطبَّع (٦٤ hex).
 * البريد نفسه ما بيتخزّنش كمعرّف مستند، فمفيش قائمة بريد في الكولكشن.
 */
export async function emailCodeDocId({ email, secret }) {
  const address = normalizeCodeEmail(email);
  if (!address || !secret) return null;
  return sign(`email:${address}`, secret);
}
