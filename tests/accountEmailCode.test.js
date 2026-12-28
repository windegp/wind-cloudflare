// كود دخول البريد: التوليد والتطبيع والتهشير وربط الكود بالبريد.
import { describe, expect, it } from "vitest";
import {
  EMAIL_CODE_LENGTH,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_SECONDS,
  EMAIL_CODE_TTL_MS,
  emailCodeDocId,
  emailCodeSecret,
  generateEmailCode,
  hashEmailCode,
  normalizeCodeEmail,
  normalizeEmailCode,
} from "@/lib/emailCode";

const SECRET = "email-code-secret-for-tests";

describe("توليد الكود", () => {
  it("ستة أرقام دايمًا، بصفر بادئ لو لزم", () => {
    const zeros = generateEmailCode((buf) => { buf[0] = 0; });
    expect(zeros).toBe("000000");
    expect(zeros).toHaveLength(EMAIL_CODE_LENGTH);
    const some = generateEmailCode((buf) => { buf[0] = 123456; });
    expect(some).toBe("123456");
  });

  it("بيرفض القيم اللي بتطلع بره النطاق بدل ما يرجّع كود بانحياز", () => {
    const code = generateEmailCode((buf) => { buf[0] = 4294967295; });
    expect(code).toBeNull();
  });

  it("عمره عشر دقايق و٥ محاولات و٦٠ ثانية إعادة إرسال", () => {
    expect(EMAIL_CODE_TTL_MS).toBe(10 * 60 * 1000);
    expect(EMAIL_CODE_MAX_ATTEMPTS).toBe(5);
    expect(EMAIL_CODE_RESEND_SECONDS).toBe(60);
  });
});

describe("تطبيع الرمز والبريد", () => {
  it("بيحوّل الأرقام العربية ويشيل المسافات", () => {
    expect(normalizeEmailCode("١٢٣٤٥٦")).toBe("123456");
    expect(normalizeEmailCode(" 12 34 56 ")).toBe("123456");
  });

  it("أي طول غير ستة أرقام = مرفوض", () => {
    expect(normalizeEmailCode("12345")).toBe("");
    expect(normalizeEmailCode("1234567")).toBe("");
    expect(normalizeEmailCode("")).toBe("");
  });

  it("البريد بيتطبّع lowercase، وغير الصالح بيرجع فاضي", () => {
    expect(normalizeCodeEmail("  User@Example.COM ")).toBe("user@example.com");
    expect(normalizeCodeEmail("user@localhost")).toBe("");
    expect(normalizeCodeEmail("user example@x.com")).toBe("");
    expect(normalizeCodeEmail("a@b.co")).toBe("a@b.co");
  });
});

describe("تهشير الكود", () => {
  it("نفس المدخلات = نفس الهاش، والكود مربوط بالبريد", async () => {
    const a = await hashEmailCode({ code: "123456", email: "a@x.com", secret: SECRET });
    const b = await hashEmailCode({ code: "123456", email: "a@x.com", secret: SECRET });
    const other = await hashEmailCode({ code: "123456", email: "b@x.com", secret: SECRET });
    expect(a).toBe(b);
    expect(a).not.toBe(other);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("البريد بيتطبّع قبل الهشير (حروف كبيرة = نفس الهاش)", async () => {
    const lower = await hashEmailCode({ code: "123456", email: "a@x.com", secret: SECRET });
    const upper = await hashEmailCode({ code: "123456", email: "A@X.com", secret: SECRET });
    expect(lower).toBe(upper);
  });

  it("بلا سرّ أو بريد أو كود صالح: null (فشل مقفول)", async () => {
    expect(await hashEmailCode({ code: "123456", email: "a@x.com", secret: "" })).toBeNull();
    expect(await hashEmailCode({ code: "123456", email: "", secret: SECRET })).toBeNull();
    expect(await hashEmailCode({ code: "12", email: "a@x.com", secret: SECRET })).toBeNull();
  });

  it("الكود نفسه ما بيظهرش في الهاش", async () => {
    const hash = await hashEmailCode({ code: "654321", email: "a@x.com", secret: SECRET });
    expect(hash).not.toContain("654321");
  });
});

describe("معرّف سجل الكود", () => {
  it("٦٤ hex، ثابت للبريد الواحد، ومختلف بين بريدين، وبلا البريد نفسه", async () => {
    const one = await emailCodeDocId({ email: "a@x.com", secret: SECRET });
    const again = await emailCodeDocId({ email: "A@X.com ", secret: SECRET });
    const two = await emailCodeDocId({ email: "b@x.com", secret: SECRET });
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(one).toBe(again);
    expect(one).not.toBe(two);
    expect(one).not.toContain("a@x.com");
  });

  it("بيرجع null لو البريد أو السرّ ناقص", async () => {
    expect(await emailCodeDocId({ email: "nope", secret: SECRET })).toBeNull();
    expect(await emailCodeDocId({ email: "a@x.com", secret: "" })).toBeNull();
  });
});

describe("سرّ التهشير", () => {
  it("بياخد المفتاح المخصّص لو موجود، وإلا سرّ الجلسة", () => {
    expect(emailCodeSecret({ EMAIL_CODE_SECRET: "dedicated", ACCOUNT_SESSION_SECRET: "session" })).toBe("dedicated");
    expect(emailCodeSecret({ ACCOUNT_SESSION_SECRET: "session" })).toBe("session");
    expect(emailCodeSecret({})).toBe("");
  });
});
