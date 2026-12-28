// ============================================
// 🎫 توكنات الحساب — رابط تأكيد البريد وإعادة تعيين الكلمة
// ============================================
//
// توكن موقّع HMAC (بسرّ الجلسة) وبلا حالة على السيرفر: الحمولة فيها النوع
// ومعرّف الحساب ووقت الانتهاء، والتوقيع بيمنع التلاعب. النوع جزء من الحمولة
// والتحقق بيطلبه صريحًا، فتوكن تأكيد البريد ما ينفعش يبقى توكن إعادة تعيين.

const encoder = new TextEncoder();

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function sign(payload, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(signature));
}

export const TOKEN_KINDS = Object.freeze({ VERIFY_EMAIL: "verify_email", RESET_PASSWORD: "reset_password" });
export const TOKEN_TTL_MS = Object.freeze({
  [TOKEN_KINDS.VERIFY_EMAIL]: 48 * 60 * 60 * 1000,
  [TOKEN_KINDS.RESET_PASSWORD]: 60 * 60 * 1000,
});

/** يبني توكنًا موقّعًا. null لو السرّ ناقص. */
export async function createAccountToken({ kind, accountId, secret = process.env.ACCOUNT_SESSION_SECRET, now = Date.now() } = {}) {
  if (!secret || !kind || !accountId) return null;
  const expiresAt = now + (TOKEN_TTL_MS[kind] || TOKEN_TTL_MS[TOKEN_KINDS.RESET_PASSWORD]);
  const payload = toBase64Url(JSON.stringify({ k: kind, a: String(accountId), e: expiresAt }));
  const signature = await sign(payload, secret);
  return `${payload}.${signature}`;
}

/** يتحقق من التوكن: النوع مطابق، والتوقيع صحيح، ولسه صالح. */
export async function readAccountToken({ token, kind, secret = process.env.ACCOUNT_SESSION_SECRET, now = Date.now() } = {}) {
  if (!secret || typeof token !== "string") return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = await sign(payload, secret);
  if (expected.length !== signature.length) return null;
  const a = encoder.encode(expected);
  const b = encoder.encode(signature);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  if (diff !== 0) return null;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || parsed.k !== kind || !parsed.a) return null;
  if (!Number.isFinite(parsed.e) || parsed.e <= now) return null;
  return { accountId: String(parsed.a), kind, expiresAt: parsed.e };
}
