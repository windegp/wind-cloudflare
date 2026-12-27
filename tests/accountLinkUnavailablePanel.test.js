// حالة الربط المجهولة على شاشة الحساب: النص المعتمد بيظهر، ومفيش زرار جوجل،
// ومفيش أي زر أو مسار يبدأ الربط.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/account/login/GoogleSignInButton", () => ({
  default: () => React.createElement("div", { "data-testid": "google-signin" }, "GoogleSignInButton"),
}));

const { default: GoogleAccount } = await import("@/app/account/GoogleAccount");

const MESSAGE = "تعذّر التحقق من حالة ربط الحسابين الآن، حدّث الصفحة وحاول بعد قليل.";
const ready = { firstName: "منى", lastName: "أحمد", phone: "0102••••476", address: "شارع", governorate: "القاهرة", city: "القاهرة", birthdate: "1995-04-02" };

describe("شاشة الحساب عند تعذّر قراءة حالة الربط", () => {
  it("تعرض النص المعتمد، بلا زرار جوجل وبلا أي زر يبدأ الربط", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial: ready, email: "m@x.com", byPhone: true,
      link: { linked: false, phoneMasked: "", unavailable: true },
      logout: null,
    }));
    expect(html).toContain(MESSAGE);
    expect(html).not.toContain("GoogleSignInButton");
    expect(html).not.toContain("data-testid=\"google-signin\"");
    // سطر الربط للعرض فقط: مش زر، فمافيش مسار يفتح تسجيل دخول جوجل.
    expect(html).toMatch(/<span>ربط حساب Google<\/span>/);
    expect(html).not.toMatch(/<button[^>]*><span>ربط حساب Google<\/span>/);
    expect(html).toContain("تعذّر التحقق");
  });

  it("الحالة الطبيعية لسه بتعرض زر الربط", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial: ready, email: "m@x.com", byPhone: true,
      link: { linked: false, phoneMasked: "" },
      logout: null,
    }));
    expect(html).not.toContain(MESSAGE);
    expect(html).toContain("ربط حساب Google");
  });
});

describe("شاشة التعديل عند تعذّر قراءة حالة الربط", () => {
  // الملف ما اتقراش ⇒ profile = {} ⇒ الشاشة الأولى هي «بياناتك»، فالرسالة لازم
  // تظهر جواها كمان، مش في لوحة الربط بس.
  const unavailable = { linked: false, phoneMasked: "", unavailable: true };
  for (const [name, byPhone] of [["جلسة الهاتف", true], ["جلسة جوجل", false]]) {
    it(`${name}: الرسالة ظاهرة في شاشة التعديل، بلا زرار جوجل وبلا زرار ربط`, () => {
      const html = renderToStaticMarkup(React.createElement(GoogleAccount, {
        initial: {}, email: "m@x.com", byPhone, link: unavailable, logout: null,
      }));
      expect(html).toContain(MESSAGE);
      expect(html).not.toContain("GoogleSignInButton");
      expect(html).not.toContain("data-testid=\"google-signin\"");
      expect(html).not.toContain("ربط حساب Google");
    });
  }
});
