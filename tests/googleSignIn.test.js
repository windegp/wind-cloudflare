import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ session: vi.fn(async () => true) }));
vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: () => true, enforceRateLimit: async () => null }));
vi.mock("@/lib/otpStore", () => ({ writeSession: h.session }));

import { POST } from "@/app/api/account/google/route";
import { verifyGoogleIdToken, GOOGLE_CLIENT_ID } from "@/lib/googleIdToken";
import { isInAppBrowser } from "@/lib/inAppBrowser";

const b64 = (value) => Buffer.from(value).toString("base64url");
let pair, jwk;
const certs = async () => new Response(JSON.stringify({ keys: [jwk] }));

async function token(overrides = {}) {
  const claims = { aud: GOOGLE_CLIENT_ID, iss: "https://accounts.google.com", exp: Date.now() / 1000 + 600,
    email_verified: true, sub: "1234567890", email: "M@x.com", name: "منى", ...overrides };
  const data = `${b64(JSON.stringify({ alg: "RS256", kid: "k1" }))}.${b64(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(data));
  return `${data}.${b64(Buffer.from(signature))}`;
}

beforeAll(async () => {
  pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
});
beforeEach(() => {
  h.session.mockClear();
  process.env.ACCOUNT_OTP_ENABLED = "false";
  process.env.ACCOUNT_SESSION_SECRET = "s".repeat(40);
  globalThis.fetch = vi.fn(certs);
});

const call = async (credential) => POST(new Request("https://windeg.com/api/account/google",
  { method: "POST", body: JSON.stringify({ credential }) }));

describe("دخول جوجل", () => {
  it("يقبل توكن صحيحًا ويرفض جمهورًا آخر أو منتهيًا أو معدّلًا", async () => {
    expect(await verifyGoogleIdToken(await token())).toMatchObject({ sub: "1234567890", email: "m@x.com" });
    expect(await verifyGoogleIdToken(await token({ aud: "other" }))).toBeNull();
    expect(await verifyGoogleIdToken(await token({ exp: 1 }))).toBeNull();
    const [a, , c] = (await token()).split(".");
    expect(await verifyGoogleIdToken(`${a}.${b64(JSON.stringify({ sub: "999999" }))}.${c}`)).toBeNull();
  });

  it("دخول فوري مستقل عن واتساب، وبلا رقم في الجلسة", async () => {
    const response = await call(await token());
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("wind_account=");
    expect(h.session.mock.calls[0][1]).toMatchObject({ googleSub: "1234567890", email: "m@x.com" });
    expect(h.session.mock.calls[0][1].phone).toBeUndefined();
  });

  it("متصفح فيسبوك وانستجرام لا يظهر فيه الزرار", () => {
    expect(isInAppBrowser("Mozilla/5.0 [FBAN/FBIOS;FBAV/400]")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; wv) Instagram")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari")).toBe(false);
  });
});
