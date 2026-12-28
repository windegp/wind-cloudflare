// رقم الموبايل المصري: كل الأشكال اللي العميل بيكتبها أو إحنا بنحفظها
// بتتطبّع لصيغة واحدة محلية قبل التحقق وقبل الإرسال، والبادئة الغلط بترفض.
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { normalizeEgyptMobile, toInternationalMobile } from "@/lib/egyptPhone";

const LOCAL = "01055351494";

describe("تطبيع رقم الموبايل", () => {
  it.each([
    ["محلي", "01055351494"],
    ["دولي بعلامة +", "+201055351494"],
    ["دولي بلا +", "201055351494"],
    ["دولي بصيغة 0020", "00201055351494"],
    ["بلا صفر بادئ", "1055351494"],
    ["مسافات", "010 5535 1494"],
    ["شرطات", "010-5535-1494"],
    ["أقواس", "(010) 5535 1494"],
    ["دولي بمسافات", "+20 105 535 1494"],
    ["نقاط", "010.5535.1494"],
  ])("%s ⇒ %s", (_label, value) => {
    expect(normalizeEgyptMobile(value)).toBe(LOCAL);
  });

  it("البادئات المقبولة كلها: 010 و011 و012 و015", () => {
    for (const prefix of ["010", "011", "012", "015"]) {
      expect(normalizeEgyptMobile(`${prefix}12345678`)).toBe(`${prefix}12345678`);
    }
  });

  it("بادئة مش موبايل مصري بترفض", () => {
    for (const prefix of ["013", "014", "016", "019", "000"]) {
      expect(normalizeEgyptMobile(`${prefix}12345678`)).toBe("");
    }
  });

  it("طول غلط بترفض", () => {
    expect(normalizeEgyptMobile("0105535149")).toBe(""); // ١٠ أرقام
    expect(normalizeEgyptMobile("010553514941")).toBe(""); // ١٢ رقم
    expect(normalizeEgyptMobile("")).toBe("");
    expect(normalizeEgyptMobile(null)).toBe("");
  });

  it("الصيغة الدولية للعرض", () => {
    expect(toInternationalMobile("01055351494")).toBe("+201055351494");
    expect(toInternationalMobile("+20 105 535 1494")).toBe("+201055351494");
    expect(toInternationalMobile("01355351494")).toBe("");
  });
});

describe("الفورم: القيمة المسبقة الدولية", () => {
  it("الرقم الدولي من الملف بيتعرض بالصيغة المحلية اللي هتتحفظ", async () => {
    const { default: GoogleAccount } = await import("@/app/account/GoogleAccount");
    const html = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial: { firstName: "إسلام", phone: "+201055351494" }, email: "m@x.com", logout: null,
    }));
    expect(html).toContain(`value="${LOCAL}"`);
    expect(html).not.toContain("+201055351494");
  });
});
