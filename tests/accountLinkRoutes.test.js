// مسارات الربط: كود واتساب صحيح مع جلسة جوجل يربط ولا يستبدل الجلسة، والكود
// الخطأ لا يكتب شيئًا، والرقم المرتبط بحساب آخر يُرفض بلا جلسة جديدة.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readOtpRecord: vi.fn(),
  incrementOtpAttempts: vi.fn(),
  deleteOtpRecord: vi.fn(),
  writeSession: vi.fn(),
  readGoogleSession: vi.fn(),
  readAccountSession: vi.fn(),
  ensureGoogleCustomer: vi.fn(),
  linkAccounts: vi.fn(),
  verifyGoogleIdToken: vi.fn(),
  stampAccountLogin: vi.fn(),
}));

vi.mock("@/lib/otpStore", () => ({
  readOtpRecord: mocks.readOtpRecord,
  incrementOtpAttempts: mocks.incrementOtpAttempts,
  deleteOtpRecord: mocks.deleteOtpRecord,
  writeSession: mocks.writeSession,
}));
vi.mock("@/lib/kv-cache", () => ({ getKV: vi.fn(async () => null) }));
vi.mock("@/lib/googleProfile", () => ({
  readGoogleSession: mocks.readGoogleSession,
  readAccountSession: mocks.readAccountSession,
  ensureGoogleCustomer: mocks.ensureGoogleCustomer,
}));
vi.mock("@/lib/googleIdToken", () => ({ verifyGoogleIdToken: mocks.verifyGoogleIdToken }));
vi.mock("@/lib/accountLink", () => ({
  linkAccounts: mocks.linkAccounts,
  LINK_ERROR: { PHONE_TAKEN: "phone_taken", GOOGLE_TAKEN: "google_taken", CONFLICT: "link_conflict", INVALID: "invalid_link" },
}));
vi.mock("@/lib/customerAccount", async (importOriginal) => ({
  ...(await importOriginal()),
  stampAccountLogin: mocks.stampAccountLogin,
}));

import { POST as verifyPost } from "@/app/api/account/otp/verify/route";
import { POST as googlePost } from "@/app/api/account/google/route";
import { hashOtpCode, OTP_TTL_MS } from "@/lib/otp";

const SECRET = "otp-secret-for-tests";
const PHONE = "01026628476";
const CODE = "123456";
const SUB = "109876543210987654321";

function verifyRequest(body) {
  return verifyPost(new Request("https://www.windeg.com/api/account/otp/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://www.windeg.com" },
    body: JSON.stringify(body),
  }));
}

function googleRequest() {
  return googlePost(new Request("https://www.windeg.com/api/account/google", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://www.windeg.com" },
    body: JSON.stringify({ credential: "id-token" }),
  }));
}

async function record(overrides = {}) {
  const codeHash = await hashOtpCode({ code: CODE, phone: PHONE, secret: SECRET });
  return { data: { phone: PHONE, codeHash, expiresAt: Date.now() + OTP_TTL_MS, attempts: 0, ...overrides }, version: "v1" };
}

beforeEach(() => {
  process.env.ACCOUNT_OTP_ENABLED = "true";
  process.env.OTP_HASH_SECRET = SECRET;
  process.env.ACCOUNT_SESSION_SECRET = "session-secret-for-tests";
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.incrementOtpAttempts.mockResolvedValue(1);
  mocks.deleteOtpRecord.mockResolvedValue(undefined);
  mocks.writeSession.mockResolvedValue(true);
  mocks.readGoogleSession.mockResolvedValue(null);
  mocks.readAccountSession.mockResolvedValue(null);
  mocks.ensureGoogleCustomer.mockResolvedValue(undefined);
  mocks.stampAccountLogin.mockResolvedValue({ stamped: true });
  mocks.linkAccounts.mockResolvedValue({ ok: true, replay: false });
  mocks.verifyGoogleIdToken.mockResolvedValue({ sub: SUB, email: "a@example.com", name: "إسلام" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/account/otp/verify مع جلسة جوجل", () => {
  it("links the confirmed phone and keeps the Google session", async () => {
    mocks.readGoogleSession.mockResolvedValue({ sub: SUB, email: "a@example.com" });
    mocks.readOtpRecord.mockResolvedValue(await record());
    const response = await verifyRequest({ phone: PHONE, code: CODE });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, linked: true });
    expect(mocks.linkAccounts).toHaveBeenCalledTimes(1);
    expect(mocks.linkAccounts.mock.calls[0][0]).toMatchObject({ googleSub: SUB, phone: PHONE });
    expect(mocks.writeSession).not.toHaveBeenCalled();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("writes nothing when the code is wrong", async () => {
    mocks.readGoogleSession.mockResolvedValue({ sub: SUB, email: "a@example.com" });
    mocks.readOtpRecord.mockResolvedValue(await record());
    const response = await verifyRequest({ phone: PHONE, code: "000000" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_code");
    expect(mocks.linkAccounts).not.toHaveBeenCalled();
    expect(mocks.writeSession).not.toHaveBeenCalled();
  });

  it("refuses a phone already linked to another Google account", async () => {
    mocks.readGoogleSession.mockResolvedValue({ sub: SUB, email: "a@example.com" });
    mocks.readOtpRecord.mockResolvedValue(await record());
    mocks.linkAccounts.mockResolvedValue({ ok: false, error: "phone_taken" });
    const response = await verifyRequest({ phone: PHONE, code: CODE });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("phone_linked_elsewhere");
    expect(mocks.writeSession).not.toHaveBeenCalled();
  });

  it("opens a normal phone session when there is no Google session", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record());
    const response = await verifyRequest({ phone: PHONE, code: CODE });
    expect(response.status).toBe(200);
    expect(mocks.linkAccounts).not.toHaveBeenCalled();
    expect(mocks.writeSession).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/account/google مع جلسة رقم", () => {
  it("links the phone session before handing out the Google session", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "phone", phone: PHONE });
    const response = await googleRequest();
    expect(response.status).toBe(200);
    expect(mocks.linkAccounts.mock.calls[0][0]).toMatchObject({ googleSub: SUB, phone: PHONE });
    expect(mocks.writeSession).toHaveBeenCalledTimes(1);
  });

  it("does not sign in when the phone belongs to another Google account", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "phone", phone: PHONE });
    mocks.linkAccounts.mockResolvedValue({ ok: false, error: "phone_taken" });
    const response = await googleRequest();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("phone_linked_elsewhere");
    expect(mocks.writeSession).not.toHaveBeenCalled();
    expect(mocks.ensureGoogleCustomer).not.toHaveBeenCalled();
  });

  it("signs in without linking when there is no phone session", async () => {
    const response = await googleRequest();
    expect(response.status).toBe(200);
    expect(mocks.linkAccounts).not.toHaveBeenCalled();
    expect(mocks.writeSession).toHaveBeenCalledTimes(1);
  });
});
