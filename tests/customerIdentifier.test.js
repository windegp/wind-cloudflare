// تعريف المعرّف: قاعدة واحدة للسيرفر والواجهة.
// الحالة اللي كسرت قبل كده: معرّف مستند فيه حروف و٨ أرقام (WIND-12345678)
// كان بيتصنّف «تليفون» في الواجهة فيترفض، والسيرفر كان بيقبله — يعني عميل
// بلا إيميل وبلا تليفون ما كانش قابل للتأكيد أصلًا.
import { describe, expect, it } from "vitest";
import { digitsOnly, identifierKind, isPhoneShaped, phoneKey } from "@/lib/customerIdentifier";
import { confirmMatchesIdentifier } from "@/lib/customerDeleteConfirm";
import { identifierMatchesCustomer } from "@/lib/customerDocumentDelete";

describe("identifierKind", () => {
  it("classifies emails", () => {
    expect(identifierKind("windegp@gmail.com")).toBe("email");
    expect(identifierKind("  A@B.CO  ")).toBe("email");
  });

  it("classifies phone-shaped values, whatever the separators", () => {
    expect(identifierKind("01055351494")).toBe("phone");
    expect(identifierKind("+201055351494")).toBe("phone");
    expect(identifierKind("0105 535 1494")).toBe("phone");
    expect(identifierKind("+20 (105) 535-1494")).toBe("phone");
  });

  it("classifies a document id with letters and 8+ digits as an id, not a phone", () => {
    expect(identifierKind("WIND-12345678")).toBe("id");
    expect(identifierKind("WIND-1234567890")).toBe("id");
    expect(identifierKind("wind-12345678")).toBe("id");
  });

  it("classifies short or empty values as an id or nothing", () => {
    expect(identifierKind("WIND-X1")).toBe("id");
    expect(identifierKind("1234567")).toBe("id");
    expect(identifierKind("")).toBe("");
  });
});

describe("isPhoneShaped", () => {
  it("refuses letters even when 8+ digits are inside", () => {
    expect(isPhoneShaped("abc01055351494")).toBe(false);
    expect(isPhoneShaped("01055351494x")).toBe(false);
    expect(isPhoneShaped("WIND-12345678")).toBe(false);
  });

  it("accepts the usual written forms", () => {
    expect(isPhoneShaped("01055351494")).toBe(true);
    expect(isPhoneShaped("+201055351494")).toBe(true);
  });
});

describe("phoneKey / digitsOnly", () => {
  it("keys on the last ten digits", () => {
    expect(phoneKey("+201055351494")).toBe("1055351494");
    expect(phoneKey("00201055351494")).toBe("1055351494");
    expect(digitsOnly("0105 535 1494")).toBe("01055351494");
  });
});

describe("السيرفر والواجهة متفقين على نفس المعرّف", () => {
  const cases = [
    { id: "WIND-12345678", customer: {}, typed: "WIND-12345678" },
    { id: "WIND-12345678", customer: {}, typed: "wind-12345678" },
    { id: "windegp@gmail.com", customer: { Email: "WindEGP@gmail.com" }, typed: "WINDEGP@GMAIL.COM" },
    { id: "01055351494", customer: { Phone: "+201055351494" }, typed: "00201055351494" },
  ];

  it.each(cases)("both accept $typed for document $id", ({ id, customer, typed }) => {
    expect(identifierMatchesCustomer(id, customer, typed)).toBe(true);
    expect(confirmMatchesIdentifier(typed, typed)).toBe(true);
  });

  it("a document id with letters and digits is accepted end to end (no email, no phone)", async () => {
    const typed = "WIND-12345678";
    expect(identifierKind(typed)).toBe("id");
    expect(confirmMatchesIdentifier(typed, typed)).toBe(true);
    expect(identifierMatchesCustomer(typed, {}, typed)).toBe(true);
    // وكتابة حروف في تليفون حقيقي لسه مرفوضة
    expect(confirmMatchesIdentifier("abc01055351494", "01055351494")).toBe(false);
  });
});
