"use client";

// ============================================
// 🔑 شاشة الدخول — أول حاجة العميل يشوفها
// ============================================
//
// حقل واحد للبريد أو الهاتف، وحقل كلمة المرور، وزرار الدخول. وتحته:
// «ليس لديك حساب؟» بزر التسجيل، وتحته «أو سجّل باستخدام Google».

import React, { useState } from "react";
import GoogleSignInButton from "./login/GoogleSignInButton";
import PasswordField from "./PasswordField";

const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 text-[14px] outline-none focus:border-[#1D4ED8]";
const primary = "flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 text-[15px] font-bold text-white disabled:opacity-60";
const link = "w-full py-2 text-[14px] font-semibold text-[#1D4ED8] underline";

const MESSAGES = {
  invalid_credentials: "البريد أو الهاتف أو كلمة المرور غير صحيحة.",
  accounts_disabled: "الحسابات غير متاحة الآن.",
  signin_unavailable: "تعذّر تسجيل الدخول الآن. يُرجى المحاولة بعد قليل.",
  google_failed: "تعذّر تسجيل الدخول بـ Google. يُرجى المحاولة مرة أخرى.",
  default: "تعذّر إتمام العملية. يُرجى المحاولة مرة أخرى.",
};

export default function SignInPanel({ onSignup = "/account?mode=signup" }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!identifier.trim() || !password) { setError(MESSAGES.invalid_credentials); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/account/signin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { window.location.reload(); return; }
      setError(MESSAGES[result?.error] || MESSAGES.default);
    } catch { setError(MESSAGES.default); }
    setBusy(false);
  }

  function googleSignIn(credential) {
    fetch("/api/account/google", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential }),
    })
      .then((response) => { if (response.ok) window.location.reload(); else setError(MESSAGES.google_failed); })
      .catch(() => setError(MESSAGES.google_failed));
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[24px] font-bold">تسجيل الدخول</h1>
        <p className="mt-1 text-[14px] leading-7 text-[#545454]">ادخل ببريدك أو رقم هاتفك وكلمة المرور.</p>
      </div>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-[13px] font-semibold">
          البريد الإلكتروني أو رقم الهاتف
          <input
            className={input}
            dir="ltr"
            autoComplete="username"
            value={identifier}
            onChange={(event) => { setIdentifier(event.target.value); setError(""); }}
          />
        </label>
        <PasswordField
          id="signin-password"
          label="كلمة المرور"
          value={password}
          autoComplete="current-password"
          onChange={(event) => { setPassword(event.target.value); setError(""); }}
        />
        {error && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{error}</p>}
        <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ الدخول…" : "تسجيل الدخول"}</button>
      </form>
      <div className="border-t border-[#EEE] pt-3">
        {/* سطر واحد: «نسيت كلمة المرور؟» ثم مسافتان ثم سؤال التسجيل ورابطه.
            السؤال رمادي فاتح والرابط أزرق، زي ما هو. */}
        <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-[13px] text-[#9CA3AF]">
          <a href="/account?mode=reset" className="text-[#1D4ED8] underline underline-offset-4">نسيت كلمة المرور؟</a>
          <span aria-hidden="true">&nbsp;&nbsp;</span>
          <span>
            ليس لديك حساب؟{" "}
            <a href={onSignup} className="font-semibold text-[#1D4ED8] underline underline-offset-4 hover:text-[#1E40AF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]">إنشاء حساب جديد</a>
          </span>
        </p>
      </div>
      <div className="border-t border-[#EEE] pt-3">
        {/* «أو» في سطر لوحدها، وبعدها الزر الرسمي في النص بمسافة واضحة. */}
        <p className="text-center text-[14px] text-[#545454]">أو</p>
        <div className="mx-auto mt-3 w-full max-w-[340px]">
          <GoogleSignInButton onCredential={googleSignIn} />
        </div>
      </div>
    </div>
  );
}
