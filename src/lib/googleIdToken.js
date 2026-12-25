// التحقق من ID token الخاص بجوجل على السيرفر (WebCrypto، يعمل على Workers).
export const GOOGLE_CLIENT_ID = "596996130193-0octlev1nhj4v9ap2k6j4sdm78dr8sg7.apps.googleusercontent.com";
const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

const bytes = (part) => Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (part) => JSON.parse(new TextDecoder().decode(bytes(part)));

/** يرجع { sub, email, name } أو null. أي شك = null. */
export async function verifyGoogleIdToken(token, { now = Date.now(), fetchImpl = fetch } = {}) {
  try {
    const [head, body, signature, extra] = String(token || "").split(".");
    if (!signature || extra !== undefined) return null;
    const header = json(head);
    if (header.alg !== "RS256") return null;
    const response = await fetchImpl(CERTS_URL);
    if (!response.ok) return null;
    const jwk = (await response.json()).keys?.find((key) => key.kid === header.kid);
    if (!jwk) return null;
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    const signed = new TextEncoder().encode(`${head}.${body}`);
    if (!(await crypto.subtle.verify(algorithm, key, bytes(signature), signed))) return null;
    const claims = json(body);
    if (claims.aud !== GOOGLE_CLIENT_ID || !ISSUERS.has(claims.iss)) return null;
    if (!(Number(claims.exp) * 1000 > now) || claims.email_verified !== true) return null;
    if (!/^\d{5,64}$/.test(String(claims.sub || ""))) return null;
    return { sub: String(claims.sub), email: String(claims.email || "").toLowerCase(), name: String(claims.name || "").slice(0, 120) };
  } catch {
    return null;
  }
}
