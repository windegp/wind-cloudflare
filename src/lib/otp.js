// ============================================
// 🔢 كود التحقق (OTP) — توليد وتخزين مُهشَّر
// ============================================
//
// قواعد ثابتة:
//   - الكود 6 أرقام من crypto.getRandomValues (توزيع متساوي، بدون انحياز %).
//   - بيتخزّن HMAC-SHA256 مع سرّ السيرفر + رقم الهاتف، عمره ما يتخزّن صريح.
//   - المقارنة constant-time.
//   - الموديول ده ما بيسجّلش أي لوج، ولا بيرجّع الكود لأي حد.

export const OTP_CODE_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60 * 1000;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const UNIFORM_RANGE = 4294967296; // 2^32
const MAX_CODE = 10 ** OTP_CODE_LENGTH;

const encoder = new TextEncoder();

function defaultRandom(buf) {
  return globalThis.crypto.getRandomValues(buf);
}

/** كود من 6 أرقام بنص، مع صفر بادئ لو لزم. توزيع متساوي (rejection sampling). */
export function generateOtpCode(getRandomValues = defaultRandom) {
  const limit = Math.floor(UNIFORM_RANGE / MAX_CODE) * MAX_CODE;
  const buf = new Uint32Array(1);
  for (let i = 0; i < 64; i += 1) {
    getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % MAX_CODE).padStart(OTP_CODE_LENGTH, "0");
  }
  // احتماله 1 في 2^32 تقريبًا: نرفض بدل ما نرجّع كود بانحياز.
  return null;
}

/** أرقام فقط، مع تحويل الأرقام العربية، وبس لو الطول صح. */
export function normalizeOtpCode(input) {
  const western = String(input ?? "")
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[^0-9]/g, "");
  return western.length === OTP_CODE_LENGTH ? western : "";
}

/** أرقام الهاتف فقط (مع تحويل الأرقام العربية)، بدون أي رموز. */
export function digitsOnly(value) {
  return String(value ?? "")
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[^0-9]/g, "");
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * HMAC-SHA256 للكود: المفتاح سرّ السيرفر، والرسالة "<هاتف>:<كود>".
 * بيرجع null لو السرّ ناقص — والنداء لازم يفشل مقفول (fail closed).
 */
export async function hashOtpCode({ code, phone, secret }) {
  const normalized = normalizeOtpCode(code);
  const digits = digitsOnly(phone);
  if (!normalized || !digits || !secret) return null;
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${digits}:${normalized}`),
  );
  return toHex(signature);
}

/** مقارنة ثابتة الوقت لنصين hex (أو أي نصين بنفس الطول). */
export function timingSafeEqual(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  if (!left || !right) return false;
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}
