// مسارات كود البريد: طلب الرمز والتحقق منه.
// القواعد المحمية هنا: نفس الرد لأي بريد (مفيش كشف حسابات)، الرمز ما بيرجعش
// في الرد، السجل بيتخزّن مُهشَّر، والكود أحادي الاستخدام.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  readEmailCodeRecord: vi.fn(),
  writeEmailCodeRecord: vi.fn(),
  incrementEmailCodeAttempts: vi.fn(),
  deleteEmailCodeRecord: vi.fn(),
  deleteExpiredEmailCodes: vi.fn(),
  checkAllowed: vi.fn(),
  recordSend: vi.fn(),
  sendMail: vi.fn(),
  writeSession: vi.fn(),
  registerNewCustomer: vi.fn(),
}));

vi.mock("@/lib/emailCodeStore", () => ({
  readEmailCodeRecord: m.readEmailCodeRecord,
  writeEmailCodeRecord: m.writeEmailCodeRecord,
  incrementEmailCodeAttempts: m.incrementEmailCodeAttempts,
  deleteEmailCodeRecord: m.deleteEmailCodeRecord,
  deleteExpiredEmailCodes: m.deleteExpiredEmailCodes,
}));
vi.mock("@/lib/emailCodeLimits", async (importOriginal) => ({
  ...(await importOriginal()),
  checkEmailCodeAllowed: m.checkAllowed,
  recordEmailCodeSend: m.recordSend,
}));
vi.mock("@/lib/accountMail", () => ({ sendLoginCodeEmail: m.sendMail }));
vi.mock("@/lib/newCustomerRegistration", () => ({ registerNewCustomer: m.registerNewCustomer }));
vi.mock("@/lib/otpStore", () => ({
  writeSession: m.writeSession,
  deleteExpiredSessions: vi.fn(async () => 0),
}));
vi.mock("@/lib/kv-cache", () => ({ getKV: vi.fn(async () => null) }));

const { POST: requestCode } = await import("@/app/api/account/email-code/request/route");
const { POST: verifyCode } = await import("@/app/api/account/email-code/verify/route");

const ORIGIN = "https://www.windeg.com";
const EMAIL = "user@example.com";

function call(handler, path, body, headers = {}) {
  return handler(new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  }));
}

const request = (body, headers) => call(requestCode, "/api/account/email-code/request", body, headers);
const verify = (body, headers) => call(verifyCode, "/api/account/email-code/verify", body, headers);

beforeEach(() => {
  process.env.ACCOUNT_SESSION_SECRET = "session-secret-for-tests";
  delete process.env.EMAIL_CODE_SECRET;
  for (const fn of Object.values(m)) fn.mockReset();
  m.readEmailCodeRecord.mockResolvedValue(null);
  m.writeEmailCodeRecord.mockResolvedValue(true);
  m.deleteEmailCodeRecord.mockResolvedValue(true);
  m.deleteExpiredEmailCodes.mockResolvedValue(0);
  m.checkAllowed.mockResolvedValue({ ok: true });
  m.recordSend.mockResolvedValue(1);
  m.sendMail.mockResolvedValue({ ok: true, id: "mail-1" });
  m.writeSession.mockResolvedValue(true);
  m.incrementEmailCodeAttempts.mockResolvedValue(1);
  m.registerNewCustomer.mockResolvedValue({ ok: true, created: true });
});

describe("طلب الرمز", () => {
  it("بيرفض الطلب من أصل تاني", async () => {
    const response = await request({ email: EMAIL }, { Origin: "https://evil.example" });
    expect(response.status).toBe(403);
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("بريد غير صالح = 400 وبلا إرسال", async () => {
    const response = await request({ email: "not-an-email" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_email" });
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("بيبعت ٦ أرقام على البريد، والسجل بيتخزّن هاش مش الكود", async () => {
    const response = await request({ email: " User@Example.com " });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.expiresInSeconds).toBe(600);
    expect(body.resendAfterSeconds).toBe(60);
    // الرد ما فيهوش الكود ولا هاش.
    expect(JSON.stringify(body)).not.toMatch(/\d{6}/);

    expect(m.sendMail).toHaveBeenCalledTimes(1);
    const [{ to, code }] = m.sendMail.mock.calls[0];
    expect(to).toBe(EMAIL);
    expect(code).toMatch(/^\d{6}$/);

    const [{ email, data }] = m.writeEmailCodeRecord.mock.calls[0];
    expect(email).toBe(EMAIL);
    expect(data.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(data)).not.toContain(code);
    expect(data.attempts).toBe(0);
    expect(data.expiresAt - data.createdAt).toBe(600000);
    expect(data.purpose).toBe("signin");
  });

  it("الرد واحد لأي بريد: مفيش كشف إن كان للبريد حساب ولا لأ", async () => {
    const first = await (await request({ email: "known@example.com" })).json();
    const second = await (await request({ email: "nobody@example.com" })).json();
    expect(Object.keys(first).sort()).toEqual(Object.keys(second).sort());
    expect(first.success).toBe(second.success);
  });

  it("حد إعادة الإرسال = 429 وبيقول كام ثانية باقية", async () => {
    m.checkAllowed.mockResolvedValue({ ok: false, reason: "resend_wait", retryAfterSeconds: 42 });
    const response = await request({ email: EMAIL });
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: "resend_wait", retryAfterSeconds: 42 });
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("سقف البريد في الساعة = 429 وبلا إرسال", async () => {
    m.checkAllowed.mockResolvedValue({ ok: false, reason: "address_hourly" });
    const response = await request({ email: EMAIL });
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: "address_hourly" });
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("فشل الإرسال = 502، والسجل بيتشال", async () => {
    m.sendMail.mockResolvedValue({ ok: false, error: "email_rejected" });
    const response = await request({ email: EMAIL });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "send_failed" });
    expect(m.deleteEmailCodeRecord).toHaveBeenCalledTimes(1);
    expect(m.recordSend).not.toHaveBeenCalled();
  });
});

describe("التحقق من الرمز", () => {
  const hash = async (code) => {
    const { hashEmailCode } = await import("@/lib/emailCode");
    return hashEmailCode({ code, email: EMAIL, secret: process.env.ACCOUNT_SESSION_SECRET });
  };

  it("نجاح: جلسة بريد متحقَّق وكوكي، والسجل بيتشال (كود أحادي الاستخدام)", async () => {
    m.readEmailCodeRecord.mockResolvedValue({ data: { codeHash: await hash("123456"), expiresAt: Date.now() + 60000, attempts: 0 } });
    const response = await verify({ email: EMAIL, code: "123456", source: "footer_banner" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true });
    expect(response.headers.get("set-cookie")).toContain("wind_account=");

    expect(m.deleteEmailCodeRecord).toHaveBeenCalledTimes(1);
    const [, session] = m.writeSession.mock.calls[0];
    expect(session).toMatchObject({ method: "email", email: EMAIL });
    expect(typeof session.emailVerifiedAt).toBe("number");
    // الجلسة ما بتحملش رقم ولا sub: البريد هو الإثبات الوحيد.
    // العميل يتنشئ فورًا بمصدره، قبل أي طلب.
    expect(m.registerNewCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ email: EMAIL, source: "footer_banner" }),
    );
    expect(session.phone).toBeUndefined();
    expect(session.googleSub).toBeUndefined();
  });

  it("كود غلط = 400 ومعاه المحاولات الباقية", async () => {
    m.readEmailCodeRecord.mockResolvedValue({ data: { codeHash: await hash("123456"), expiresAt: Date.now() + 60000, attempts: 0 } });
    m.incrementEmailCodeAttempts.mockResolvedValue(2);
    const response = await verify({ email: EMAIL, code: "999999" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_code", attemptsRemaining: 3 });
    expect(m.writeSession).not.toHaveBeenCalled();
  });

  it("بعد ٥ محاولات = 429 وبلا جلسة", async () => {
    m.readEmailCodeRecord.mockResolvedValue({ data: { codeHash: await hash("123456"), expiresAt: Date.now() + 60000, attempts: 4 } });
    m.incrementEmailCodeAttempts.mockResolvedValue(6);
    const response = await verify({ email: EMAIL, code: "123456" });
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: "too_many_attempts" });
    expect(m.writeSession).not.toHaveBeenCalled();
  });

  it("كود منتهي = 400 والسجل بيتشال", async () => {
    m.readEmailCodeRecord.mockResolvedValue({ data: { codeHash: await hash("123456"), expiresAt: Date.now() - 1, attempts: 0 } });
    const response = await verify({ email: EMAIL, code: "123456" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "code_expired" });
    expect(m.deleteEmailCodeRecord).toHaveBeenCalled();
    expect(m.writeSession).not.toHaveBeenCalled();
  });

  it("مفيش سجل = code_expired (استخدام تاني لنفس الكود)", async () => {
    m.readEmailCodeRecord.mockResolvedValue(null);
    const response = await verify({ email: EMAIL, code: "123456" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "code_expired" });
  });

  it("لو المحاولة ما اتسجلتش، التحقق بيرفض (fail closed)", async () => {
    m.readEmailCodeRecord.mockResolvedValue({ data: { codeHash: await hash("123456"), expiresAt: Date.now() + 60000, attempts: 0 } });
    m.incrementEmailCodeAttempts.mockResolvedValue(null);
    const response = await verify({ email: EMAIL, code: "123456" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "verify_unavailable" });
    expect(m.writeSession).not.toHaveBeenCalled();
  });

  it("سجل تالف (هاش مش hex) = code_expired ومش فتح", async () => {
    m.readEmailCodeRecord.mockResolvedValue({ data: { codeHash: "not-a-hash", expiresAt: Date.now() + 60000, attempts: 0 } });
    const response = await verify({ email: EMAIL, code: "123456" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "code_expired" });
    expect(m.writeSession).not.toHaveBeenCalled();
  });

  it("بيرفض التحقق من أصل تاني", async () => {
    const response = await verify({ email: EMAIL, code: "123456" }, { Origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });
});
