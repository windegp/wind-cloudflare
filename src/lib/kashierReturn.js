// Kashier sends the customer back to merchantRedirect with the transaction result
// in the query string, signed with the Payment API Key. Kashier documents the
// signature over a fixed, ordered list of parameters and the literal string
// "null" for any parameter that is absent from the redirect:
// https://developers.kashier.io/docs/direct-api/hashing (section "Signature")
//
// This module only builds and checks that signature. It never decides that money
// moved on its own: the caller must still match amount/currency against the
// stored checkout attempt, and the webhook remains the only writer of effects.

export const KASHIER_RETURN_FIELDS = [
  "paymentStatus",
  "cardDataToken",
  "maskedCard",
  "merchantOrderId",
  "orderId",
  "cardBrand",
  "orderReference",
  "transactionId",
  "amount",
  "currency",
];

/** A parameter missing from the redirect is signed as the literal "null". */
export function normalizeReturnValue(value) {
  return typeof value === "string" && value !== "" ? value : "null";
}

/** The exact string Kashier signs, in Kashier's fixed order, values not encoded. */
export function buildKashierReturnSignatureBody(params = {}) {
  return KASHIER_RETURN_FIELDS.map(field => `${field}=${normalizeReturnValue(params[field])}`).join("&");
}

/** Constant-time comparison: same work for equal and unequal inputs. */
export function timingSafeEqualHex(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function signKashierReturn(params, apiKey) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(apiKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(buildKashierReturnSignatureBody(params))
  );
  return Array.from(new Uint8Array(signature)).map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * True only when the redirect carries a well-formed signature that matches the
 * documented HMAC for its own parameters. A missing key, a missing signature or
 * any non-hex value is false, never a pass.
 */
export async function verifyKashierReturnSignature(params, apiKey) {
  if (!apiKey || !params || typeof params.signature !== "string") return false;
  if (!/^[0-9a-f]{64}$/i.test(params.signature)) return false;
  try {
    return timingSafeEqualHex(await signKashierReturn(params, apiKey), params.signature);
  } catch (_) {
    return false;
  }
}
