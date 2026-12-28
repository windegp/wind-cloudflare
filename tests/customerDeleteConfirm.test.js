// تأكيد كتابة معرّف العميل قبل الحذف (نفس منطق الواجهة، ملف مستقل يُختبر).
import { describe, expect, it } from "vitest";
import { confirmMatchesIdentifier, phoneKeyOf } from "@/lib/customerDeleteConfirm";

const PHONE = "01055351494";
const EMAIL = "windegp@gmail.com";

describe("confirmMatchesIdentifier — إيميل", () => {
  it("accepts the same email in any case", () => {
    expect(confirmMatchesIdentifier(EMAIL, EMAIL)).toBe(true);
    expect(confirmMatchesIdentifier("WINDEGP@GMAIL.COM", EMAIL)).toBe(true);
    expect(confirmMatchesIdentifier("  windegp@gmail.com  ", EMAIL)).toBe(true);
  });

  it("rejects a different email or an empty input", () => {
    expect(confirmMatchesIdentifier("other@x.com", EMAIL)).toBe(false);
    expect(confirmMatchesIdentifier("", EMAIL)).toBe(false);
    expect(confirmMatchesIdentifier("windegp@gmail", EMAIL)).toBe(false);
  });
});

describe("confirmMatchesIdentifier — تليفون", () => {
  it("accepts the phone forms the matcher allows", () => {
    expect(confirmMatchesIdentifier(PHONE, PHONE)).toBe(true);
    expect(confirmMatchesIdentifier("+201055351494", PHONE)).toBe(true);
    expect(confirmMatchesIdentifier("00201055351494", PHONE)).toBe(true);
    expect(confirmMatchesIdentifier("0105 535 1494", PHONE)).toBe(true);
    expect(confirmMatchesIdentifier("+20 (105) 535-1494", PHONE)).toBe(true);
  });

  it("rejects letters, even when the digits inside match", () => {
    expect(confirmMatchesIdentifier("abc01055351494", PHONE)).toBe(false);
    expect(confirmMatchesIdentifier("01055351494x", PHONE)).toBe(false);
    expect(confirmMatchesIdentifier("01055351494@x.com", PHONE)).toBe(false);
  });

  it("rejects a different number or a fragment", () => {
    expect(confirmMatchesIdentifier("01111111111", PHONE)).toBe(false);
    expect(confirmMatchesIdentifier("51494", PHONE)).toBe(false);
    expect(confirmMatchesIdentifier("", PHONE)).toBe(false);
  });
});

describe("confirmMatchesIdentifier — معرّف مستند", () => {
  it("compares a non-phone id without case sensitivity", () => {
    expect(confirmMatchesIdentifier("WIND-X1", "WIND-X1")).toBe(true);
    expect(confirmMatchesIdentifier("wind-x1", "WIND-X1")).toBe(true);
    expect(confirmMatchesIdentifier("WIND-X2", "WIND-X1")).toBe(false);
  });

  it("accepts a document id that contains letters and 8+ digits", () => {
    expect(confirmMatchesIdentifier("WIND-12345678", "WIND-12345678")).toBe(true);
    expect(confirmMatchesIdentifier("wind-12345678", "WIND-12345678")).toBe(true);
    expect(confirmMatchesIdentifier("WIND-12345679", "WIND-12345678")).toBe(false);
  });
});

describe("phoneKeyOf", () => {
  it("keys on the last ten digits", () => {
    expect(phoneKeyOf("+201055351494")).toBe("1055351494");
    expect(phoneKeyOf("00201055351494")).toBe("1055351494");
    expect(phoneKeyOf("01055351494")).toBe("1055351494");
  });
});
