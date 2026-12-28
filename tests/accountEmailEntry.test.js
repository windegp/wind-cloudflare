// شاشة الدخول بالبريد: خانة واحدة بسهم إرسال جوّاها، وتحتها «أو» ثم جوجل.
// الشكل ده قرار المالك (٢٠٢٨-١٢-٢٨): مفيش زرار تحت الخانة، ومفيش كلمة مرور.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/googleIdToken", () => ({ GOOGLE_CLIENT_ID: "test-client-id" }));

const { default: EmailSignIn, arrowClass } = await import("@/app/account/EmailSignIn");

describe("شاشة إدخال البريد", () => {
  const html = renderToStaticMarkup(React.createElement(EmailSignIn));

  it("بلا شعار (قرار المالك: مفيش لوجو جوّه الحساب)، والعنوان فصحى", () => {
    expect(html).not.toContain("/logo.png");
    expect(html).toContain("تسجيل الدخول");
    expect(html).toContain("أدخل بريدك الإلكتروني وسنرسل إليك رمز تحقق.");
  });

  it("خانة بريد واحدة بسهم إرسال جوّاها، ومفيش زرار تحتها", () => {
    expect(html).toContain('type="email"');
    expect(html).toContain('aria-label="متابعة"');
    expect(html).not.toContain("إرسال الرمز");
    // الخانة LTR (البريد إنجليزي) والسهم على الشمال — آخر السطر في RTL.
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("left-1.5");
    // والنص نفسه ملزوق بحرف الخانة اليمين (تحت العنوان)، والسهم في الطرف التاني.
    expect(html).toContain("text-right");
    expect(html).not.toContain("text-left");
  });

  it("«أو» في سطر لوحدها، وزر Google تحتها بنفس العرض", () => {
    expect(html).toContain(">أو<");
    expect(html).toContain('data-google-action="signin"');
    expect(html).toContain("المتابعة بحساب Google");
  });

  it("مفيش كلمة مرور ولا رابط تسجيل على الشاشة", () => {
    expect(html).not.toContain("كلمة المرور");
    expect(html).not.toContain("إنشاء حساب");
    expect(html).not.toContain("نسيت كلمة المرور");
  });

  it("روابط السياسات في الفوتر", () => {
    expect(html).toContain('href="/policies/privacy-policy"');
    expect(html).toContain('href="/policies/terms-of-service"');
  });
});

describe("سهم الإرسال", () => {
  it("فاضي: سهم بسيط بلا إطار", () => {
    const empty = arrowClass(false);
    expect(empty).toContain("bg-transparent");
    expect(empty).toContain("text-[#111]");
    expect(empty).not.toContain("text-white");
    expect(empty).not.toContain("bg-[#111]");
  });

  it("فيه نص: سهم أبيض داخل إطار أسود", () => {
    const filled = arrowClass(true);
    expect(filled).toContain("bg-[#111]");
    expect(filled).toContain("text-white");
    expect(filled).not.toContain("bg-transparent");
  });

  it("الحالتين في نفس المكان (الشمال، نص الارتفاع)", () => {
    for (const value of [true, false]) {
      expect(arrowClass(value)).toContain("absolute left-1.5 top-1/2");
      expect(arrowClass(value)).toContain("-translate-y-1/2");
    }
  });
});
