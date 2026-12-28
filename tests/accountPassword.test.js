// حساب بكلمة مرور: تخزين هاش، تسجيل، دخول، وإعادة تعيين — والكلمة نفسها ما
// بتتخزنش ولا بتتطبعش في أي سجل.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ docs: new Map(), mail: vi.fn(), session: vi.fn() }));

vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: async (collection, id) => {
      const row = h.docs.get(`${collection}/${id}`);
      return row ? { id, data: structuredClone(row.data), version: row.version } : null;
    },
    query: async (collection, options = {}) => {
      const filter = options.filters?.[0];
      return [...h.docs.entries()]
        .filter(([key]) => key.startsWith(`${collection}/`))
        .map(([key, row]) => ({ id: key.slice(collection.length + 1), data: structuredClone(row.data), version: row.version }))
        .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value));
    },
    commit: async (writes) => {
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        const current = h.docs.get(key);
        if (write.create && current) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        h.docs.set(key, { data: { ...(current?.data || {}), ...write.data }, version: `v${(h.docs.size || 0) + 1}` });
      }
    },
  },
  OrderStoreError: class OrderStoreError extends Error {},
}));
vi.mock("@/lib/otpStore", () => ({ writeSession: (...args) => h.session(...args) }));
vi.mock("@/lib/accountMail", () => ({
  sendVerificationEmail: (...args) => h.mail("verify", ...args),
  sendResetEmail: (...args) => h.mail("reset", ...args),
}));
vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: () => true, enforceRateLimit: () => null }));
vi.mock("@/lib/rateLimit", () => ({ getClientIP: () => "1.2.3.4" }));
vi.mock("@/lib/accountFlags", () => ({ isAccountOtpEnabled: () => true }));

import { hashPassword, verifyPassword, passwordProblem } from "@/lib/accountPassword";
import { createAccount, readCredential, setPassword, verifyCredentials, markVerified } from "@/lib/accountCredentials";
import { createAccountToken, readAccountToken, TOKEN_KINDS } from "@/lib/accountTokens";
import { POST as signup } from "@/app/api/account/signup/route";
import { POST as signin } from "@/app/api/account/signin/route";
import { POST as resetRequest } from "@/app/api/account/password/reset/route";
import { POST as resetConfirm } from "@/app/api/account/password/reset/confirm/route";

process.env.ACCOUNT_SESSION_SECRET = "session-secret-for-tests";
const EMAIL = "islam@example.com";
const PASSWORD = "Str0ngPass!2026";

const post = (handler, body, origin = "https://www.windeg.com") => handler(new Request("https://www.windeg.com/api/account", {
  method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body),
}));

beforeEach(() => {
  h.docs.clear();
  h.mail.mockReset().mockResolvedValue({ ok: true, id: "mail-1" });
  h.session.mockReset().mockResolvedValue(true);
});

describe("هاش كلمة المرور", () => {
  it("scrypt بملح لكل حساب، والكلمة مش موجودة في السجل", async () => {
    const a = await hashPassword(PASSWORD);
    const b = await hashPassword(PASSWORD);
    expect(a.algo).toBe("scrypt");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(JSON.stringify(a)).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, a)).toBe(true);
    expect(await verifyPassword("wrong-password", a)).toBe(false);
    expect(await verifyPassword(PASSWORD, { ...a, hash: "00" })).toBe(false);
    expect(await verifyPassword(PASSWORD, null)).toBe(false);
  });

  it("سياسة الطول", () => {
    expect(passwordProblem("1234567")).toBe("password_too_short");
    expect(passwordProblem("x".repeat(129))).toBe("password_too_long");
    expect(passwordProblem("")).toBe("password_required");
    expect(passwordProblem(PASSWORD)).toBe("");
  });

  it("الكلمة ما بتتطبعش في أي سجل أثناء الهاش والتحقق", async () => {
    const spies = ["log", "error", "warn", "info", "debug"].map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    const record = await hashPassword(PASSWORD);
    await verifyPassword(PASSWORD, record);
    await verifyPassword("wrong-password", record);
    for (const spy of spies) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(PASSWORD);
      spy.mockRestore();
    }
  });
});

describe("التسجيل", () => {
  it("بريد جديد: 200 + جلسة + بريد تأكيد، والهاش هو المخزَّن", async () => {
    const response = await post(signup, { email: EMAIL, phone: "+201055351494", password: PASSWORD, firstName: "إسلام" });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, verificationSent: true });
    expect(response.headers.get("set-cookie")).toContain("wind_account=");
    expect(h.mail).toHaveBeenCalledWith("verify", expect.objectContaining({ to: EMAIL }));
    const record = await readCredential(EMAIL);
    expect(record.data.password.algo).toBe("scrypt");
    expect(JSON.stringify(record.data)).not.toContain(PASSWORD);
    // الرقم بيتخزن محلي، وفهرسه بيرجّع للحساب.
    expect(record.data.phone).toBe("01055351494");
    expect(h.docs.get("WindAccountPhoneIndex/01055351494").data.accountId).toBe(EMAIL);
  });

  it("بريد عنده حساب: 409 مع عرض إعادة التعيين، وبلا أي كتابة", async () => {
    await post(signup, { email: EMAIL, password: PASSWORD });
    const before = h.docs.get(`WindAccountCredentials/${EMAIL}`).data.password.hash;
    h.session.mockClear();
    const response = await post(signup, { email: EMAIL, password: "OtherPass!2026" });
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body).toMatchObject({ success: false, error: "email_registered", resetAvailable: true });
    expect(h.session).not.toHaveBeenCalled();
    expect(h.docs.get(`WindAccountCredentials/${EMAIL}`).data.password.hash).toBe(before);
  });

  it("كلمة مرور قصيرة أو بريد غلط: 400 بلا كتابة", async () => {
    expect((await post(signup, { email: EMAIL, password: "short" })).status).toBe(400);
    expect((await post(signup, { email: "not-an-email", password: PASSWORD })).status).toBe(400);
    expect(h.docs.size).toBe(0);
  });
});

describe("الدخول", () => {
  beforeEach(async () => { await post(signup, { email: EMAIL, phone: "01055351494", password: PASSWORD }); });

  it("بريد + كلمة صح: 200 وجلسة", async () => {
    h.session.mockClear();
    const response = await post(signin, { identifier: EMAIL, password: PASSWORD });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("wind_account=");
    expect(h.session.mock.calls[0][1]).toMatchObject({ method: "password", accountId: EMAIL });
  });

  it("بالرقم الدولي كمان", async () => {
    const response = await post(signin, { identifier: "+20 105 535 1494", password: PASSWORD });
    expect(response.status).toBe(200);
  });

  it("كلمة غلط أو حساب مش موجود: 401 بنفس الرسالة", async () => {
    const wrong = await post(signin, { identifier: EMAIL, password: "WrongPass!2026" });
    const missing = await post(signin, { identifier: "nobody@example.com", password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    expect((await wrong.json()).error).toBe("invalid_credentials");
    expect((await missing.json()).error).toBe("invalid_credentials");
  });
});

describe("إعادة تعيين كلمة المرور", () => {
  beforeEach(async () => { await post(signup, { email: EMAIL, password: PASSWORD }); });

  it("الطلب بيبعت رابط للحساب الموجود، وبرد واحد للحساب المش موجود", async () => {
    h.mail.mockClear();
    expect((await post(resetRequest, { email: EMAIL })).status).toBe(200);
    expect(h.mail).toHaveBeenCalledWith("reset", expect.objectContaining({ to: EMAIL }));
    h.mail.mockClear();
    const missing = await post(resetRequest, { email: "nobody@example.com" });
    expect(missing.status).toBe(200);
    expect((await missing.json()).success).toBe(true);
    expect(h.mail).not.toHaveBeenCalled();
  });

  it("التوكن بيغيّر الكلمة، والتوكن الغلط أو المنتهي بيترفض", async () => {
    const token = await createAccountToken({ kind: TOKEN_KINDS.RESET_PASSWORD, accountId: EMAIL });
    const response = await post(resetConfirm, { token, password: "BrandNewPass!2027" });
    expect(response.status).toBe(200);
    expect(await verifyCredentials({ identifier: EMAIL, password: "BrandNewPass!2027" })).toMatchObject({ ok: true });
    expect(await verifyCredentials({ identifier: EMAIL, password: PASSWORD })).toMatchObject({ ok: false });

    expect((await post(resetConfirm, { token: `${token}x`, password: "AnotherPass!2028" })).status).toBe(400);
    const expired = await createAccountToken({ kind: TOKEN_KINDS.RESET_PASSWORD, accountId: EMAIL, now: Date.now() - 2 * 60 * 60 * 1000 });
    expect((await post(resetConfirm, { token: expired, password: "AnotherPass!2028" })).status).toBe(400);
  });

  it("توكن تأكيد البريد ما ينفعش يبقى توكن إعادة تعيين", async () => {
    const verifyToken = await createAccountToken({ kind: TOKEN_KINDS.VERIFY_EMAIL, accountId: EMAIL });
    expect(await readAccountToken({ token: verifyToken, kind: TOKEN_KINDS.RESET_PASSWORD })).toBeNull();
    expect((await post(resetConfirm, { token: verifyToken, password: "AnotherPass!2028" })).status).toBe(400);
  });
});

describe("تأكيد الملكية", () => {
  it("markVerified بيعلّم البريد/الرقم مرة واحدة", async () => {
    await createAccount({ email: EMAIL, phone: "01055351494", password: PASSWORD });
    expect(await markVerified(EMAIL, "email")).toBe(true);
    const record = await readCredential(EMAIL);
    expect(record.data.emailVerifiedAt).toBeGreaterThan(0);
    expect(record.data.phoneVerifiedAt).toBeNull();
  });

  it("setPassword بيسيب الحساب يشتغل بالكلمة الجديدة", async () => {
    await createAccount({ email: EMAIL, password: PASSWORD });
    await setPassword(EMAIL, "ThirdPass!2029");
    expect(await verifyCredentials({ identifier: EMAIL, password: "ThirdPass!2029" })).toMatchObject({ ok: true });
  });
});
