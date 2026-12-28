// ============================================
// 🔐 كلمات المرور — scrypt + ملح لكل حساب
// ============================================
//
// القواعد:
//   - مفيش كلمة مرور نص صريح في أي مكان: التخزين هاش scrypt بملح عشوائي لكل حساب.
//   - المقارنة بـ`timingSafeEqual` على البايتات (مقارنة ثابتة الزمن).
//   - مفيش كلمة مرور في أي سجل: الدوال هنا ما بتطبعش ولا بترجّع القيمة.
//   - الحد الأدنى ٨ حروف، والأقصى ١٢٨ (حد عملي يمنع الإساءة، مش سرّ).

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
const KEY_LENGTH = 32;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** "" لو الكلمة مقبولة، أو رمز الخطأ. */
export function passwordProblem(value) {
  const password = typeof value === "string" ? value : "";
  if (!password) return "password_required";
  if (password.length < PASSWORD_MIN_LENGTH) return "password_too_short";
  if (password.length > PASSWORD_MAX_LENGTH) return "password_too_long";
  return "";
}

function derive(password, salt) {
  return new Promise((resolve, reject) => {
    scrypt(String(password), salt, KEY_LENGTH, SCRYPT, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** يبني سجل التخزين: ملح عشوائي + هاش. مفيش كلمة المرور جواه. */
export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const key = await derive(password, salt);
  return {
    algo: "scrypt",
    salt,
    hash: key.toString("hex"),
    keyLength: KEY_LENGTH,
    params: { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p },
  };
}

/** مقارنة ثابتة الزمن. أي سجل تالف = false (فشل مغلق)، مش استثناء. */
export async function verifyPassword(password, record) {
  try {
    if (!record || record.algo !== "scrypt") return false;
    const expected = Buffer.from(String(record.hash || ""), "hex");
    if (expected.length !== (Number(record.keyLength) || KEY_LENGTH)) return false;
    const key = await derive(password, String(record.salt || ""));
    if (key.length !== expected.length) return false;
    return timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}
