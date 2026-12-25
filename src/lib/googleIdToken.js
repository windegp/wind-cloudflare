// التحقق من ID token الخاص بجوجل على السيرفر (WebCrypto، يعمل على Workers).
export const GOOGLE_CLIENT_ID = "596996130193-0octlev1nhj4v9ap2k6j4sdm78dr8sg7.apps.googleusercontent.com";
const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
// هامش تسامح على انتهاء التوكن: ساعة الخادم قد تتأخر عن جوجل ثواني.
export const CLOCK_SKEW_MS = 60_000;
// حين لا يرسل جوجل Cache-Control: max-age نستخدم خمس دقائق صريحة.
export const DEFAULT_CERTS_TTL_MS = 5 * 60_000;

const bytes = (part) => Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (part) => JSON.parse(new TextDecoder().decode(bytes(part)));

/** كاش الشهادات في ذاكرة العملية: kid ⇒ JWK، وصلاحية من max-age في رد جوجل. */
let certCache = { keys: new Map(), expiresAt: 0 };

/** للاختبارات فقط: يفرّغ الكاش بين الحالات. */
export function resetGoogleCertCache() { certCache = { keys: new Map(), expiresAt: 0 }; }

function ttlFrom(response) {
  const header = String(response?.headers?.get?.("cache-control") || "");
  const match = /max-age\s*=\s*(\d+)/i.exec(header);
  const seconds = match ? Number(match[1]) : 0;
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_CERTS_TTL_MS;
}

/** جلب واحد من جوجل. أي فشل أو رد غير 200 ⇒ null (لا يُستخدم كاش قديم). */
async function fetchCerts(fetchImpl, now) {
  try {
    const response = await fetchImpl(CERTS_URL);
    if (!response || !response.ok) return null;
    const body = await response.json();
    const keys = new Map((Array.isArray(body?.keys) ? body.keys : [])
      .filter((key) => key && typeof key.kid === "string" && key.kid)
      .map((key) => [key.kid, key]));
    if (!keys.size) return null;
    certCache = { keys, expiresAt: now + ttlFrom(response) };
    return certCache;
  } catch (_) {
    return null;
  }
}

/** مفتاح الـkid: من الكاش، وإن لم يوجد جلب واحد إضافي (تدوير المفاتيح) ثم رفض. */
async function certFor(kid, fetchImpl, now) {
  if (!certCache.keys.size || now >= certCache.expiresAt) {
    if (!(await fetchCerts(fetchImpl, now))) return null;
  }
  if (certCache.keys.has(kid)) return certCache.keys.get(kid);
  if (!(await fetchCerts(fetchImpl, now))) return null;
  return certCache.keys.get(kid) || null;
}

/** يرجع { sub, email, name } أو null. أي شك = null. */
export async function verifyGoogleIdToken(token, { now = Date.now(), fetchImpl = fetch } = {}) {
  try {
    const [head, body, signature, extra] = String(token || "").split(".");
    if (!signature || extra !== undefined) return null;
    const header = json(head);
    if (header.alg !== "RS256") return null;
    const jwk = await certFor(header.kid, fetchImpl, now);
    if (!jwk) return null;
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    const signed = new TextEncoder().encode(`${head}.${body}`);
    if (!(await crypto.subtle.verify(algorithm, key, bytes(signature), signed))) return null;
    const claims = json(body);
    if (claims.aud !== GOOGLE_CLIENT_ID || !ISSUERS.has(claims.iss)) return null;
    // هامش ٦٠ ثانية: توكن انتهى قبل أقل من دقيقة يُقبل، وأكثر يُرفض.
    if (!(Number(claims.exp) * 1000 + CLOCK_SKEW_MS > now) || claims.email_verified !== true) return null;
    if (!/^\d{5,64}$/.test(String(claims.sub || ""))) return null;
    return { sub: String(claims.sub), email: String(claims.email || "").toLowerCase(), name: String(claims.name || "").slice(0, 120) };
  } catch {
    return null;
  }
}
