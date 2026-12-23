// اختبارات مسار التحقق: القفل بعد 3 محاولات، والسجلات التالفة،
// والفشل المقفول لما عدّاد المحاولات مايتسجّلش، والنجاح بجلسة.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readOtpRecord: vi.fn(),
  incrementOtpAttempts: vi.fn(),
  deleteOtpRecord: vi.fn(),
  writeSession: vi.fn(),
}));

vi.mock("@/lib/otpStore", () => ({
  readOtpRecord: mocks.readOtpRecord,
  incrementOtpAttempts: mocks.incrementOtpAttempts,
  deleteOtpRecord: mocks.deleteOtpRecord,
  writeSession: mocks.writeSession,
}));

vi.mock("@/lib/kv-cache", () => ({ getKV: vi.fn(async () => null) }));

// نختم تاريخ الحساب عند الدخول، لكن الدخول لا يعتمد على نجاح الختم.
const stampMock = vi.hoisted(() => vi.fn(async () => ({ stamped: true, id: "01026628476" })));
vi.mock("@/lib/customerAccount", async (importOriginal) => ({
  ...(await importOriginal()),
  stampAccountLogin: stampMock,
}));

import { POST } from "@/app/api/account/otp/verify/route";
import { hashOtpCode, OTP_TTL_MS } from "@/lib/otp";

const SECRET = "otp-secret-for-tests";
const PHONE = "01026628476";
const CODE = "123456";
const URL_ = "https://www.windeg.com/api/account/otp/verify";

function post(body, headers = {}) {
  return POST(new Request(URL_, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://www.windeg.com", ...headers },
    body: JSON.stringify(body),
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
  mocks.readOtpRecord.mockReset();
  mocks.incrementOtpAttempts.mockReset();
  mocks.incrementOtpAttempts.mockResolvedValue(1);
  mocks.deleteOtpRecord.mockReset();
  mocks.writeSession.mockReset();
  mocks.writeSession.mockResolvedValue(true);
  mocks.deleteOtpRecord.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/account/otp/verify", () => {
  it("is closed when the flag is off", async () => {
    process.env.ACCOUNT_OTP_ENABLED = "false";
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("accounts_disabled");
  });

  it("rejects a cross-origin caller", async () => {
    const response = await post({ phone: PHONE, code: CODE }, { Origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });

  it("locks out at three attempts", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record({ attempts: 3 }));
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(429);
    expect((await response.json()).error).toBe("too_many_attempts");
  });

  it("treats a non-numeric attempt counter as locked", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record({ attempts: "many" }));
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(429);
  });

  it("treats a missing or unparsable expiry as expired", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record({ expiresAt: "later" }));
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("code_expired");
  });

  it("treats a malformed stored hash as expired", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record({ codeHash: "not-a-hash" }));
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("code_expired");
  });

  it("counts a wrong code and reports the remaining attempts", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record());
    mocks.incrementOtpAttempts.mockResolvedValue(2);
    const response = await post({ phone: PHONE, code: "000000" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_code", attemptsRemaining: 1 });
  });

  it("fails closed when the attempt counter cannot be committed", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record());
    mocks.incrementOtpAttempts.mockResolvedValue(null);
    const response = await post({ phone: PHONE, code: "000000" });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("verify_unavailable");
  });

  it("opens a session on the right code and clears the record", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record());
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(response.headers.get("set-cookie")).toContain("wind_account=");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(mocks.deleteOtpRecord).toHaveBeenCalledWith(PHONE);
    expect(mocks.writeSession).toHaveBeenCalledTimes(1);
  });

  it("stamps the account date on a successful verify", async () => {
    stampMock.mockClear();
    mocks.readOtpRecord.mockResolvedValue(await record());
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(200);
    expect(stampMock).toHaveBeenCalledTimes(1);
    expect(stampMock.mock.calls[0][0].phone).toBe(PHONE);
  });

  it("still opens the session when the stamp fails", async () => {
    stampMock.mockClear();
    stampMock.mockRejectedValueOnce(new Error("customers down"));
    mocks.readOtpRecord.mockResolvedValue(await record());
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("wind_account=");
  });

  it("does not open a session when the store refuses the write", async () => {
    mocks.readOtpRecord.mockResolvedValue(await record());
    mocks.writeSession.mockResolvedValue(false);
    const response = await post({ phone: PHONE, code: CODE });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("session_failed");
  });
});
