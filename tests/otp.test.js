// اختبارات الكود الخام: التوليد، التطبيع، الهاش، والمقارنة.
// لا يوجد أي اتصال بشبكة ولا أي إرسال حقيقي.
import { describe, expect, it } from "vitest";
import {
  OTP_CODE_LENGTH,
  OTP_TTL_MS,
  generateOtpCode,
  hashOtpCode,
  normalizeOtpCode,
  timingSafeEqual,
  digitsOnly,
} from "@/lib/otp";

describe("generateOtpCode", () => {
  it("returns exactly six digits, leading zero preserved", () => {
    const code = generateOtpCode((buf) => { buf[0] = 7; return buf; });
    expect(code).toHaveLength(OTP_CODE_LENGTH);
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(code).toBe("000007");
  });

  it("rejects out-of-range random values instead of biasing the result", () => {
    const values = [4_294_000_000, 12];
    let call = 0;
    const code = generateOtpCode((buf) => {
      buf[0] = values[call];
      call += 1;
      return buf;
    });
    expect(call).toBe(2);
    expect(code).toBe("000012");
  });

  it("produces six digits across many real draws", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(generateOtpCode()).toMatch(/^[0-9]{6}$/);
    }
  });
});

describe("normalizeOtpCode", () => {
  it("accepts western digits, spaces and Arabic-Indic digits", () => {
    expect(normalizeOtpCode(" 123 456 ")).toBe("123456");
    expect(normalizeOtpCode("١٢٣٤٥٦")).toBe("123456");
  });

  it("rejects wrong lengths and non-digits", () => {
    expect(normalizeOtpCode("12345")).toBe("");
    expect(normalizeOtpCode("1234567")).toBe("");
    expect(normalizeOtpCode("abcdef")).toBe("");
    expect(normalizeOtpCode(null)).toBe("");
  });
});

describe("hashOtpCode", () => {
  const secret = "test-secret-value";

  it("is deterministic for the same phone and code", async () => {
    const a = await hashOtpCode({ code: "123456", phone: "01026628476", secret });
    const b = await hashOtpCode({ code: "123456", phone: "01026628476", secret });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("binds the hash to the phone, the code and the secret", async () => {
    const base = await hashOtpCode({ code: "123456", phone: "01026628476", secret });
    expect(await hashOtpCode({ code: "123456", phone: "01000000000", secret })).not.toBe(base);
    expect(await hashOtpCode({ code: "123457", phone: "01026628476", secret })).not.toBe(base);
    expect(await hashOtpCode({ code: "123456", phone: "01026628476", secret: "other" })).not.toBe(base);
  });

  it("never returns a hash without a secret (fail closed)", async () => {
    expect(await hashOtpCode({ code: "123456", phone: "01026628476", secret: "" })).toBeNull();
  });

  it("does not put the code in the hash input", async () => {
    const hash = await hashOtpCode({ code: "123456", phone: "01026628476", secret });
    expect(hash).not.toContain("123456");
  });
});

describe("timingSafeEqual", () => {
  it("matches equal strings and rejects everything else", () => {
    expect(timingSafeEqual("abc123", "abc123")).toBe(true);
    expect(timingSafeEqual("abc123", "abc124")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(false);
    expect(timingSafeEqual(null, "abc")).toBe(false);
  });
});

describe("constants and helpers", () => {
  it("keeps the agreed five-minute validity", () => {
    expect(OTP_TTL_MS).toBe(5 * 60 * 1000);
    expect(OTP_CODE_LENGTH).toBe(6);
  });

  it("digitsOnly strips everything else", () => {
    expect(digitsOnly("+20 102 662-8476")).toBe("201026628476");
  });
});
