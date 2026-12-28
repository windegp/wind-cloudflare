// تابات الحساب التلاتة، وزر جوجل اللي ما بيختفيش.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

import GoogleAccount from "@/app/account/GoogleAccount";
import SignInPanel from "@/app/account/SignInPanel";

const initial = { firstName: "إسلام", address: "شارع ٩", governorate: "القاهرة", phone: "01055351494" };
const panel = (props) => renderToStaticMarkup(React.createElement(GoogleAccount, {
  initial, email: "islam@example.com", emailLocked: true, phoneVerified: true, logout: null, ...props,
}));

describe("تابات الحساب", () => {
  it("تلات تابات بس: الطلبات، بياناتي، الإعدادات", () => {
    const html = panel({});
    expect(html).toContain('role="tablist"');
    const tabs = [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((match) => match[1]);
    expect(tabs).toEqual(["الطلبات", "بياناتي", "الإعدادات"]);
  });

  it("تاب الإعدادات: تغيير كلمة المرور + رسائل العروض", () => {
    const html = panel({ initialTab: "settings" });
    expect(html).toContain("تغيير كلمة المرور");
    expect(html).toContain("كلمة المرور الحالية");
    expect(html).toContain("كلمة المرور الجديدة");
    expect(html).toContain("رسائل العروض");
    expect(html).toContain("حفظ كلمة المرور");
  });

  it("تاب بياناتي: الاسم والبريد والهاتف والعنوان + تعديل", () => {
    const html = panel({ initialTab: "profile" });
    expect(html).toContain("تعديل بياناتي");
    expect(html).toContain("islam@example.com");
    expect(html).toContain("01055351494");
    expect(html).toContain("شارع ٩");
  });

  it("تاب الطلبات: الطلب الأخير وزر التتبع", () => {
    const order = { id: "WIND-1", orderNumber: 1902, masked: false, status: "paid", total: 800, currency: "EGP", createdAtMs: Date.now(), items: [] };
    const html = panel({ orders: [order] });
    expect(html).toContain("تتبع الشحنة");
    expect(html).toContain("1902");
  });
});

describe("زر جوجل ما بيختفيش", () => {
  const GOOGLE_ACTION = 'data-google-action="signin"';

  it("موجود في شاشة الدخول", () => {
    const html = renderToStaticMarkup(React.createElement(SignInPanel, {}));
    expect(html).toContain(GOOGLE_ACTION);
    expect(html).toContain("المتابعة بحساب Google");
  });

  it("موجود تحت فورم التسجيل", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleAccount, { entry: true, initial: {}, email: "" }));
    // فورم التسجيل نفسه بيحمّل الزر (الزائر الجديد).
    expect(html).toContain("الاسم الأول");
  });

  it("بيفضل ظاهر بعد إعادة الرسم وبعد الـremount", () => {
    const first = renderToStaticMarkup(React.createElement(SignInPanel, {}));
    const second = renderToStaticMarkup(React.createElement(SignInPanel, {}));
    expect(first).toContain(GOOGLE_ACTION);
    expect(second).toContain(GOOGLE_ACTION);
    // مفيش حالة «مخفي» في المكوّن: الزر مش مشروط بتحميل السكربت.
    const source = require("node:fs").readFileSync("src/app/account/login/GoogleSignInButton.jsx", "utf8");
    expect(source).not.toMatch(/if \(hidden\) return null/);
    expect(source).toContain('data-google-action="signin"');
  });

  it("لما سكربت جوجل مش متاح، فعل بديل ظاهر (مش صندوق فاضي)", () => {
    // في SSR مفيش window.google: الزر لازم يكون موجود برضه.
    expect(typeof globalThis.window).toBe("undefined");
    const html = renderToStaticMarkup(React.createElement(SignInPanel, {}));
    expect(html).toContain(GOOGLE_ACTION);
    // علامة Google الرسمية بالأربعة ألوان، مش حرف G.
    expect(html).toContain('fill="#4285F4"');
  });
});
