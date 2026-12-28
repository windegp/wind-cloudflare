// @vitest-environment jsdom
// خانة كلمة المرور: أيقونة العين بتقلب النوع والوصف، والـautocomplete صح في
// كل سياق، ورابط التسجيل في نفس سطر السؤال.
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

import PasswordField from "@/app/account/PasswordField";
import SignInPanel from "@/app/account/SignInPanel";
import PasswordResetPanel from "@/app/account/PasswordResetPanel";
import GoogleAccount from "@/app/account/GoogleAccount";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root = null;
let host = null;

function render(element) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(element); });
  return host;
}

afterEach(() => {
  if (root) act(() => { root.unmount(); });
  if (host) host.remove();
  root = null; host = null;
});

describe("أيقونة إظهار/إخفاء كلمة المرور", () => {
  it("بتبدأ مخفية، وبالضغط بتظهر الكلمة والوصف بيتغيّر، وبالضغط تاني بتختفي", () => {
    const container = render(React.createElement(PasswordField, { id: "p1", label: "كلمة المرور", value: "secret123" }));
    const input = container.querySelector("#p1");
    expect(input.type).toBe("password");
    const toggle = container.querySelector('button[aria-controls="p1"]');
    expect(toggle.getAttribute("aria-label")).toBe("إظهار كلمة المرور");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    act(() => { toggle.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(container.querySelector("#p1").type).toBe("text");
    expect(container.querySelector('button[aria-controls="p1"]').getAttribute("aria-label")).toBe("إخفاء كلمة المرور");
    expect(container.querySelector('button[aria-controls="p1"]').getAttribute("aria-pressed")).toBe("true");

    act(() => { container.querySelector('button[aria-controls="p1"]').dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(container.querySelector("#p1").type).toBe("password");
  });

  it("القيمة بتفضل زي ما هي لما النوع يتغيّر", () => {
    const container = render(React.createElement(PasswordField, { id: "p2", value: "Str0ngPass" }));
    act(() => { container.querySelector('button[aria-controls="p2"]').dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(container.querySelector("#p2").value).toBe("Str0ngPass");
  });
});

describe("autocomplete لمديري كلمات المرور", () => {
  it("شاشة الدخول: username للبريد/الهاتف و current-password للكلمة، وجوّه form بزرار إرسال", () => {
    const container = render(React.createElement(SignInPanel, {}));
    expect(container.querySelector('input[autocomplete="username"]')).toBeTruthy();
    expect(container.querySelector('input[autocomplete="current-password"]')).toBeTruthy();
    expect(container.querySelector("form")).toBeTruthy();
    expect(container.querySelector('button[type="submit"]')).toBeTruthy();
  });

  it("التسجيل: new-password", () => {
    const container = render(React.createElement(GoogleAccount, { entry: true, signup: true, initial: {}, email: "" }));
    expect(container.querySelector('input[autocomplete="new-password"]')).toBeTruthy();
    expect(container.querySelector('input[autocomplete="email"]')).toBeTruthy();
    expect(container.querySelector("form")).toBeTruthy();
  });

  it("إعادة التعيين: new-password", () => {
    const container = render(React.createElement(PasswordResetPanel, { token: "t" }));
    expect(container.querySelector('input[autocomplete="new-password"]')).toBeTruthy();
    expect(container.querySelector("form")).toBeTruthy();
  });

  it("الإعدادات: current-password و new-password", () => {
    const container = render(React.createElement(GoogleAccount, {
      initial: { firstName: "إسلام", address: "شارع", phone: "01055351494" }, email: "m@x.com", phoneVerified: true, initialTab: "settings",
    }));
    expect(container.querySelector('input[autocomplete="current-password"]')).toBeTruthy();
    expect(container.querySelector('input[autocomplete="new-password"]')).toBeTruthy();
  });
});

describe("رابط التسجيل في سطر السؤال", () => {
  it("«ليس لديك حساب؟» و«إنشاء حساب جديد» في نفس الـ<p>، والرابط أزرق", () => {
    const container = render(React.createElement(SignInPanel, {}));
    const paragraph = [...container.querySelectorAll("p")].find((node) => node.textContent.includes("ليس لديك حساب؟"));
    expect(paragraph).toBeTruthy();
    // السطر فيه «نسيت كلمة المرور؟» وبعدها مسافتان وبعدها سؤال التسجيل ورابطه.
    const links = [...paragraph.querySelectorAll("a")];
    expect(links.map((a) => a.textContent)).toEqual(["نسيت كلمة المرور؟", "إنشاء حساب جديد"]);
    const signup = links[1];
    expect(signup.className).toContain("text-[#1D4ED8]");
    expect(paragraph.textContent.replace(/\s+/g, " ").trim())
      .toBe("نسيت كلمة المرور؟ ليس لديك حساب؟ إنشاء حساب جديد");
    // السؤال نفسه رمادي فاتح.
    expect(paragraph.className).toContain("text-[#9CA3AF]");
  });
});
