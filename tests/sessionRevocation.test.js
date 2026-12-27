// إبطال كل جلسات الحساب — من غير هجرة ومن غير مسّ ببيانات العملاء.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: null, sameOrigin: vi.fn(() => true), googleProfile: vi.fn(),
  ipLimit: vi.fn(() => null), checkLimit: vi.fn(async () => ({ allowed: true, resetTime: 0 })),
}));
vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: h.sameOrigin, enforceRateLimit: (...a) => h.ipLimit(...a) }));
vi.mock("@/lib/rateLimit", () => ({
  getClientIP: () => "1.2.3.4",
  checkRateLimit: (...a) => h.checkLimit(...a),
  createRateLimitResponse: (resetTime) => new Response(JSON.stringify({ error: "too_many_requests" }),
    { status: 429, headers: { "x-reset": String(resetTime || 0) } }),
}));
vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminDelete: async (c, id) => { h.store.docs.delete(`${c}/${id}`); } }));
vi.mock("@/lib/googleIdToken", () => ({ verifyGoogleIdToken: h.googleProfile, GOOGLE_CLIENT_ID: "x" }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: (...a) => h.store.get(...a),
    query: (...a) => h.store.query(...a),
    commit: (...a) => h.store.commit(...a),
  },
  OrderStoreError: class OrderStoreError extends Error {
    constructor(code, status) { super(code); this.code = code; this.status = status; }
  },
}));

import { readSession, writeSession, SESSION_COLLECTION } from "@/lib/otpStore";
import { readEpoch, sessionEpochMatches, planRevocation, revokeSessions,
  PHONE_IDENTITY_COLLECTION, GOOGLE_IDENTITY_COLLECTION, SESSION_EPOCH_FIELD } from "@/lib/sessionEpoch";
import { readAccountSession } from "@/lib/googleProfile";
import { buildSessionToken } from "@/lib/customerSession";
import { hashOtpCode } from "@/lib/otp";
import { GET as accountGet } from "@/app/api/account/route";
import { DELETE as revokeAll } from "@/app/api/account/sessions/route";
import { POST as otpVerify } from "@/app/api/account/otp/verify/route";
import { POST as googleLogin } from "@/app/api/account/google/route";

const PHONE = "01012345678";
const SUB = "1234567890";
const SECRET = "test-secret";
const OTP_SECRET = "otp-secret";
const SID = "a".repeat(64);
const SID2 = "b".repeat(64);
const ALIVE = () => ({ createdAt: Date.now(), expiresAt: Date.now() + 60_000 });
let docs, versions, serial, store;
const key = (c, id) => `${c}/${id}`;
const put = (c, id, data) => { docs.set(key(c, id), structuredClone(data)); versions.set(key(c, id), String(++serial)); };
const get = (c, id) => docs.get(key(c, id));
const bump = (c, id, data) => { docs.set(key(c, id), { ...docs.get(key(c, id)), ...data }); versions.set(key(c, id), String(++serial)); };

beforeEach(() => {
  process.env.ACCOUNT_SESSION_SECRET = SECRET;
  process.env.ACCOUNT_OTP_ENABLED = "true";
  process.env.OTP_HASH_SECRET = OTP_SECRET;
  h.sameOrigin.mockReturnValue(true);
  h.googleProfile.mockReset();
  h.ipLimit.mockReset().mockReturnValue(null);
  h.checkLimit.mockReset().mockResolvedValue({ allowed: true, resetTime: 0 });
  docs = new Map(); versions = new Map(); serial = 0;
  store = {
    docs,
    get: async (c, id) => (docs.has(key(c, id)) ? { data: structuredClone(docs.get(key(c, id))), version: versions.get(key(c, id)) } : null),
    query: async () => [],
    commit: async (writes) => {
      for (const w of writes) {
        const k = key(w.collection, w.id);
        if ((w.create && docs.has(k)) || (w.version && versions.get(k) !== w.version)) {
          throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        }
      }
      for (const w of writes) {
        const k = key(w.collection, w.id);
        docs.set(k, w.merge && docs.has(k) ? { ...docs.get(k), ...structuredClone(w.data) } : structuredClone(w.data));
        versions.set(k, String(++serial));
      }
    },
  };
  h.store = store;
});
afterEach(() => { delete process.env.ACCOUNT_SESSION_SECRET; delete process.env.ACCOUNT_OTP_ENABLED; delete process.env.OTP_HASH_SECRET; });

async function cookieRequest(sessionId, extra = {}) {
  const value = await buildSessionToken({ sessionId, secret: SECRET });
  return { cookies: { get: () => ({ value }) }, headers: { get: () => null },
    url: "https://windeg.com/api/account", ...extra };
}
const sessionIdFromCookie = (header) => String(header || "").split(";")[0].split("=")[1].split(".")[0];
const liveSession = (id, data) => put(SESSION_COLLECTION, id, { ...ALIVE(), ...data });

describe("١) الغياب = 0، وأي قيمة موجودة غير صالحة = تالف (بما فيها null)", () => {
  it("غائب = 0", () => {
    expect(readEpoch({ data: {} })).toEqual({ state: "absent", value: 0 });
  });
  it.each([[null], ["0"], ["abc"], [1.5], [-1], [true]])("%s = تالف", (value) => {
    expect(readEpoch({ data: { [SESSION_EPOCH_FIELD]: value } })).toEqual({ state: "invalid", value: null });
  });
  it("null على الهوية: الجلسة مرفوضة وكتابة جلسة جديدة تفشل والإبطال يرفض", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: null });
    liveSession(SID, { phone: PHONE, [SESSION_EPOCH_FIELD]: 0 });
    expect(await readSession(SID)).toBeNull();
    expect(await writeSession(SID2, { phone: PHONE, ...ALIVE() })).toBe(false);
    await expect(revokeSessions({ data: { phone: PHONE } })).rejects.toMatchObject({ code: "SESSION_EPOCH_INVALID" });
  });
  it("null على الجلسة: مرفوضة حتى لو الهوية سليمة", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    liveSession(SID, { phone: PHONE, [SESSION_EPOCH_FIELD]: null });
    expect(await readSession(SID)).toBeNull();
  });
});

describe("ختم الإصدار عند إنشاء الجلسة", () => {
  it("جلسة رقم تُختم بإصدار ملف الرقم", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 4 });
    expect(await writeSession(SID, { phone: PHONE, ...ALIVE() })).toBe(true);
    expect(get(SESSION_COLLECTION, SID)[SESSION_EPOCH_FIELD]).toBe(4);
  });
  it("جلسة جوجل تُختم بإصدار حساب جوجل", async () => {
    put(GOOGLE_IDENTITY_COLLECTION, SUB, { [SESSION_EPOCH_FIELD]: 2 });
    expect(await writeSession(SID, { method: "google", googleSub: SUB, ...ALIVE() })).toBe(true);
    expect(get(SESSION_COLLECTION, SID)[SESSION_EPOCH_FIELD]).toBe(2);
  });
  it("حساب بلا ملف: 0 وتبقى صالحة", async () => {
    expect(await writeSession(SID, { phone: PHONE, ...ALIVE() })).toBe(true);
    expect(get(SESSION_COLLECTION, SID)[SESSION_EPOCH_FIELD]).toBe(0);
    expect(await readSession(SID)).toBeTruthy();
  });
  it("الدخول بعد الإبطال شغّال", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    await revokeSessions({ data: { phone: PHONE } });
    expect(await readSession(SID)).toBeNull();
    expect(await writeSession(SID2, { phone: PHONE, ...ALIVE() })).toBe(true);
    expect(await readSession(SID2)).toBeTruthy();
  });
});

describe("٢) سباق إنشاء الجلسة مع الإبطال", () => {
  it("إبطال يقع بعد الإنشاء مباشرة: الجلسة تُمسح وتُعاد المحاولة بالإصدار الجديد", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    const original = store.commit;
    let raced = false;
    store.commit = async (writes) => {
      const result = await original(writes);
      // أول إنشاء جلسة: نُحاكي إبطالًا وقع في نفس اللحظة.
      if (!raced && writes.some((w) => w.collection === SESSION_COLLECTION)) {
        raced = true;
        bump(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 1 });
      }
      return result;
    };
    expect(await writeSession(SID, { phone: PHONE, ...ALIVE() })).toBe(true);
    expect(raced).toBe(true);
    expect(get(SESSION_COLLECTION, SID)[SESSION_EPOCH_FIELD]).toBe(1);
    expect(await readSession(SID)).toBeTruthy();
  });

  it("إبطال بعد إعادة القراءة وقبل استخدام الكوكي: تُصدَر الجلسة وأول طلب يرفضها", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    // writeSession خلص بنجاح (قرأ 0، أنشأ، أعاد القراءة فلقى 0).
    expect(await writeSession(SID, { phone: PHONE, ...ALIVE() })).toBe(true);
    expect(get(SESSION_COLLECTION, SID)[SESSION_EPOCH_FIELD]).toBe(0);
    // الإبطال وقع بعد آخر قراءة — يعني بعد ما الجلسة اتعملت.
    bump(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 1 });
    expect(await readSession(SID)).toBeNull();
    const request = await cookieRequest(SID);
    expect(await readAccountSession(request)).toBeNull();
    expect(await (await accountGet(request)).json()).toMatchObject({ signedIn: false });
  });

  it("الإصدار بيفضل يتغير: فشل واضح بدل جلسة ميتة", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    const original = store.commit;
    let n = 0;
    store.commit = async (writes) => {
      const result = await original(writes);
      if (writes.some((w) => w.collection === SESSION_COLLECTION)) bump(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: ++n });
      return result;
    };
    expect(await writeSession(SID, { phone: PHONE, ...ALIVE() }, { attempts: 3 })).toBe(false);
    expect(get(SESSION_COLLECTION, SID)).toBeUndefined();
  });
});

describe("٣) ثبات بيانات الربط", () => {
  it("الربط اتغيّر بين القراءة والكتابة: precondition يفشل، إعادة الخطة تبطل الربط الجديد", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0, googleSub: SUB });
    put(GOOGLE_IDENTITY_COLLECTION, SUB, { [SESSION_EPOCH_FIELD]: 0 });
    put(GOOGLE_IDENTITY_COLLECTION, "999", { [SESSION_EPOCH_FIELD]: 0 });
    const original = store.commit;
    let raced = false;
    store.commit = async (writes) => {
      if (!raced) {
        raced = true;
        bump(PHONE_IDENTITY_COLLECTION, PHONE, { googleSub: "999" }); // الربط اتغيّر
        throw Object.assign(new Error("precondition"), { code: "ORDER_WRITE_CONFLICT" });
      }
      return original(writes);
    };
    const epochs = await revokeSessions({ data: { phone: PHONE } });
    expect(epochs).toEqual([1, 1]);
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(1);
    expect(get(GOOGLE_IDENTITY_COLLECTION, "999")[SESSION_EPOCH_FIELD]).toBe(1);
    expect(get(GOOGLE_IDENTITY_COLLECTION, SUB)[SESSION_EPOCH_FIELD]).toBe(0);
  });

  it("حساب مربوط: الخطة تضم الهوية وهوية الربط بنسختيهما", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0, googleSub: SUB });
    put(GOOGLE_IDENTITY_COLLECTION, SUB, { [SESSION_EPOCH_FIELD]: 0 });
    const plan = await planRevocation({ data: { phone: PHONE } });
    expect(plan.map((p) => p.id)).toEqual([PHONE, SUB]);
    expect(plan.every((p) => typeof p.version === "string")).toBe(true);
  });
});

describe("الذرية والتزامن", () => {
  it("فشل الهويتين في commit واحد: مفيش ولا واحدة اتغيّرت", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0, googleSub: SUB });
    put(GOOGLE_IDENTITY_COLLECTION, SUB, { [SESSION_EPOCH_FIELD]: 0 });
    const original = store.commit;
    store.commit = async () => { throw new Error("firestore down"); };
    await expect(revokeSessions({ data: { phone: PHONE } })).rejects.toThrow("firestore down");
    store.commit = original;
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(0);
    expect(get(GOOGLE_IDENTITY_COLLECTION, SUB)[SESSION_EPOCH_FIELD]).toBe(0);
  });

  it("إبطالان متزامنان: 1 و2، والنهائي 2", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    const [a, b] = await Promise.all([revokeSessions({ data: { phone: PHONE } }), revokeSessions({ data: { phone: PHONE } })]);
    expect([a[0], b[0]].sort()).toEqual([1, 2]);
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(2);
  });

  it("تعارض متكرر: 503", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    store.commit = async () => { throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" }); };
    await expect(revokeSessions({ data: { phone: PHONE } })).rejects.toMatchObject({ code: "SESSION_EPOCH_CONFLICT", status: 503 });
  });
});

describe("٤) مسار الإبطال يتحقق من صلاحية الجلسة", () => {
  it("جلسة منتهية: 200 بلا إبطال، والكوكي بيتمسح", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    put(SESSION_COLLECTION, SID, { phone: PHONE, [SESSION_EPOCH_FIELD]: 0, createdAt: Date.now() - 1000, expiresAt: Date.now() - 1 });
    const response = await revokeAll(await cookieRequest(SID));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ revoked: 0 });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(0);
  });

  it("تجاوز حد الـIP: 429 ومفيش bump", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    h.ipLimit.mockReturnValue(new Response(JSON.stringify({ error: "too_many_requests" }), { status: 429 }));
    const response = await revokeAll(await cookieRequest(SID));
    expect(response.status).toBe(429);
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(0);
    expect(h.ipLimit).toHaveBeenCalledWith(expect.anything(), "ACCOUNT_SESSIONS_REVOKE");
  });

  it("تجاوز حد الهوية: 429 ومفيش bump", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    h.checkLimit.mockResolvedValue({ allowed: false, resetTime: 1900000000 });
    const response = await revokeAll(await cookieRequest(SID));
    expect(response.status).toBe(429);
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(0);
    const key = h.checkLimit.mock.calls[0][0];
    expect(key).toMatch(new RegExp(`^account:${PHONE_IDENTITY_COLLECTION}:[0-9a-f]{16}$`));
    expect(key).not.toContain(PHONE);
    expect(h.checkLimit.mock.calls[0][1]).toBe("ACCOUNT_SESSIONS_REVOKE");
  });

  it("مفتاح الهوية بصمة مستقرة، ومفيش رقم خام في أي مفتاح", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    await revokeAll(await cookieRequest(SID));
    await revokeAll(await cookieRequest(SID));
    const keys = h.checkLimit.mock.calls.map(([k]) => k);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(k).not.toContain(PHONE);
      expect(k).toMatch(new RegExp(`^account:${PHONE_IDENTITY_COLLECTION}:[0-9a-f]{16}$`));
    }
    expect(new Set(keys).size).toBe(1); // deterministic عبر النداءات
  });

  it("داخل الحد: يمر ويبطل", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    expect((await revokeAll(await cookieRequest(SID))).status).toBe(200);
    expect(get(PHONE_IDENTITY_COLLECTION, PHONE)[SESSION_EPOCH_FIELD]).toBe(1);
  });

  it("same-origin مرفوض: 403", async () => {
    h.sameOrigin.mockReturnValue(false);
    expect((await revokeAll({ cookies: { get: () => undefined } })).status).toBe(403);
  });
});

describe("٥) تكامل عبر مساري الدخول الحقيقيين", () => {
  it("POST /api/account/otp/verify: الجلسة الناتجة تاخد إصدار الرقم", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 3 });
    const code = "123456";
    put("WindAccountOtp", PHONE, { codeHash: await hashOtpCode({ code, phone: PHONE, secret: OTP_SECRET }),
      expiresAt: Date.now() + 60_000, attempts: 0, createdAt: Date.now() });
    const response = await otpVerify({ json: async () => ({ phone: PHONE, code }),
      headers: { get: () => null }, url: "https://windeg.com/api/account/otp/verify",
      cookies: { get: () => undefined } });
    expect(response.status).toBe(200);
    const sessionId = sessionIdFromCookie(response.headers.get("set-cookie"));
    expect(get(SESSION_COLLECTION, sessionId)[SESSION_EPOCH_FIELD]).toBe(3);
    expect(await readSession(sessionId)).toBeTruthy();
  });

  it("POST /api/account/google: الجلسة الناتجة تاخد إصدار حساب جوجل", async () => {
    put(GOOGLE_IDENTITY_COLLECTION, SUB, { [SESSION_EPOCH_FIELD]: 5 });
    h.googleProfile.mockResolvedValue({ sub: SUB, email: "m@x.com", name: "M" });
    const response = await googleLogin({ json: async () => ({ credential: "c" }),
      headers: { get: () => null }, url: "https://windeg.com/api/account/google",
      cookies: { get: () => undefined } });
    expect(response.status).toBe(200);
    const sessionId = sessionIdFromCookie(response.headers.get("set-cookie"));
    expect(get(SESSION_COLLECTION, sessionId)[SESSION_EPOCH_FIELD]).toBe(5);
    expect(await readSession(sessionId)).toBeTruthy();
  });
});

describe("تكامل: كل مسارات الحساب ترفض بعد الإبطال", () => {
  it("الجلسة القديمة ترفضها قراءة الحساب وGET /api/account", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    const request = await cookieRequest(SID);
    expect(await readAccountSession(request)).toMatchObject({ method: "phone", phone: PHONE });
    expect(await (await accountGet(request)).json()).toMatchObject({ signedIn: true });

    const response = await revokeAll(await cookieRequest(SID));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");

    expect(await readAccountSession(request)).toBeNull();
    expect(await (await accountGet(request)).json()).toMatchObject({ signedIn: false });
    expect(await readSession(SID)).toBeNull();
  });

  it("جلسة جوجل ترفضها قراءة الحساب بعد إبطال حساب جوجل", async () => {
    put(GOOGLE_IDENTITY_COLLECTION, SUB, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { method: "google", googleSub: SUB, email: "m@x.com", ...ALIVE() });
    const request = await cookieRequest(SID);
    expect(await readAccountSession(request)).toMatchObject({ method: "google", sub: SUB });
    expect((await revokeAll(request)).status).toBe(200);
    expect(await readAccountSession(request)).toBeNull();
  });

  it("فشل الإبطال: 503 والكوكي مش بيتمسح", async () => {
    put(PHONE_IDENTITY_COLLECTION, PHONE, { [SESSION_EPOCH_FIELD]: 0 });
    await writeSession(SID, { phone: PHONE, ...ALIVE() });
    store.commit = async () => { throw new Error("firestore down"); };
    const response = await revokeAll(await cookieRequest(SID));
    expect(response.status).toBe(503);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
