// كاش شهادات جوجل وهامش انتهاء التوكن.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOCK_SKEW_MS, DEFAULT_CERTS_TTL_MS, GOOGLE_CLIENT_ID, resetGoogleCertCache, verifyGoogleIdToken } from "@/lib/googleIdToken";

const b64 = (value) => Buffer.from(value).toString("base64url");
const NOW = 1_800_000_000_000;
let pair, jwk;
let fetches;

const certsResponse = (keys, cacheControl) => ({
  ok: true,
  headers: { get: (name) => (String(name).toLowerCase() === "cache-control" ? (cacheControl ?? null) : null) },
  json: async () => ({ keys }),
});

async function token({ kid = "k1", exp = Math.floor(NOW / 1000) + 600, sub = "1234567890", ...rest } = {}) {
  const claims = { aud: GOOGLE_CLIENT_ID, iss: "https://accounts.google.com", exp, email_verified: true, sub, email: "M@x.com", name: "منى", ...rest };
  const data = `${b64(JSON.stringify({ alg: "RS256", kid }))}.${b64(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(data));
  return `${data}.${b64(Buffer.from(signature))}`;
}

const fetchOnce = (...args) => certsResponse(...args);

beforeAll(async () => {
  pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
});

beforeEach(() => {
  resetGoogleCertCache();
  fetches = 0;
});

describe("كاش الشهادات", () => {
  it("الجلب الثاني خلال مدة الصلاحية لا يلمس الشبكة", async () => {
    const fetchImpl = vi.fn(async () => { fetches += 1; return fetchOnce([jwk], "public, max-age=3600"); });
    expect(await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl })).toMatchObject({ sub: "1234567890" });
    expect(await verifyGoogleIdToken(await token(), { now: NOW + 60_000, fetchImpl })).toMatchObject({ sub: "1234567890" });
    expect(fetches).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("بعد انتهاء max-age يُجلب من جديد", async () => {
    const fetchImpl = vi.fn(async () => { fetches += 1; return fetchOnce([jwk], "public, max-age=60"); });
    await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl });
    await verifyGoogleIdToken(await token(), { now: NOW + 61_000, fetchImpl });
    expect(fetches).toBe(2);
  });

  it("بلا Cache-Control نستخدم خمس دقائق صريحة", async () => {
    const fetchImpl = vi.fn(async () => { fetches += 1; return fetchOnce([jwk], null); });
    await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl });
    await verifyGoogleIdToken(await token(), { now: NOW + DEFAULT_CERTS_TTL_MS - 1000, fetchImpl });
    expect(fetches).toBe(1);
    await verifyGoogleIdToken(await token(), { now: NOW + DEFAULT_CERTS_TTL_MS + 1000, fetchImpl });
    expect(fetches).toBe(2);
  });

  it("تدوير المفتاح: kid جديد يعمل جلبًا واحدًا إضافيًا ثم ينجح", async () => {
    const rotated = { ...jwk, kid: "k2" };
    const fetchImpl = vi.fn(async () => { fetches += 1; return fetchOnce(fetches === 1 ? [jwk] : [jwk, rotated], "max-age=3600"); });
    expect(await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl })).toMatchObject({ sub: "1234567890" });
    expect(await verifyGoogleIdToken(await token({ kid: "k2" }), { now: NOW, fetchImpl })).toMatchObject({ sub: "1234567890" });
    expect(fetches).toBe(2);
  });

  it("kid مجهول بعد الجلب الإضافي يُرفض", async () => {
    const fetchImpl = vi.fn(async () => { fetches += 1; return fetchOnce([jwk], "max-age=3600"); });
    expect(await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl })).toMatchObject({ sub: "1234567890" });
    expect(await verifyGoogleIdToken(await token({ kid: "k9" }), { now: NOW, fetchImpl })).toBeNull();
    expect(fetches).toBe(2);
  });

  it("فشل جوجل أو رد غير 200 يرفض الدخول", async () => {
    expect(await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl: async () => ({ ok: false }) })).toBeNull();
    expect(await verifyGoogleIdToken(await token(), { now: NOW, fetchImpl: async () => { throw new Error("network"); } })).toBeNull();
  });
});

describe("هامش انتهاء التوكن", () => {
  it("منتهٍ بـ٥٩ ثانية يُقبل، وبـ٦١ ثانية يُرفض", async () => {
    const fetchImpl = vi.fn(async () => fetchOnce([jwk], "max-age=3600"));
    const exp = Math.floor(NOW / 1000);
    expect(CLOCK_SKEW_MS).toBe(60_000);
    expect(await verifyGoogleIdToken(await token({ exp }), { now: NOW + 59_000, fetchImpl })).toMatchObject({ sub: "1234567890" });
    resetGoogleCertCache();
    expect(await verifyGoogleIdToken(await token({ exp }), { now: NOW + 61_000, fetchImpl })).toBeNull();
  });

  it("الحد بالظبط ٦٠ ثانية: يُقبل عند ٥٩٬٩٩٩ ويُرفض عند ٦٠٬٠٠٠", async () => {
    const fetchImpl = vi.fn(async () => fetchOnce([jwk], "max-age=3600"));
    const exp = Math.floor(NOW / 1000);
    expect(await verifyGoogleIdToken(await token({ exp }), { now: NOW + 59_999, fetchImpl })).not.toBeNull();
    resetGoogleCertCache();
    expect(await verifyGoogleIdToken(await token({ exp }), { now: NOW + 60_000, fetchImpl })).toBeNull();
  });
});
