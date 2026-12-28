"use client";

// ============================================
// 🔁 إعادة تعيين كلمة المرور
// ============================================
//
// طلب رابط بالبريد، ثم تعيين كلمة مرور جديدة من الرابط (`?token=…`).

import React, { useState } from "react";
import PasswordField from "./PasswordField";

const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 text-[14px] outline-none focus:border-[#1D4ED8]";
const primary = "flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 text-[15px] font-bold text-white disabled:opacity-60";

const MESSAGES = {
  invalid_email: "البريد الإلكتروني غير صحيح.",
  password_too_short: "كلمة المرور قصيرة: ٨ حروف على الأقل.",
  password_too_long: "كلمة المرور طويلة جدًا.",
  password_required: "اكتب كلمة المرور الجديدة.",
  invalid_token: "الرابط غير صالح أو منتهي. اطلب رابطًا جديدًا.",
  accounts_disabled: "الحسابات غير متاحة الآن.",
  default: "تعذّر إتمام العملية. يُرجى المحاولة مرة أخرى.",
};

export default function PasswordResetPanel({ token = "" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);

  async function request(event) {
    event.preventDefault();
    setMessage("");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setMessage(MESSAGES.invalid_email); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/account/password/reset", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) setSent(true);
      else setMessage(MESSAGES[result?.error] || MESSAGES.default);
    } catch { setMessage(MESSAGES.default); }
    setBusy(false);
  }

  async function confirm(event) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      const response = await fetch("/api/account/password/reset/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) setDone(true);
      else setMessage(MESSAGES[result?.error] || MESSAGES.default);
    } catch { setMessage(MESSAGES.default); }
    setBusy(false);
  }

  if (done) {
    return (
      <div className="space-y-3">
        <h1 className="text-[24px] font-bold">تم تعيين كلمة المرور</h1>
        <p className="text-[14px] leading-7 text-[#545454]">تقدر تسجّل الدخول بكلمة المرور الجديدة.</p>
        <a href="/account" className={primary}>تسجيل الدخول</a>
      </div>
    );
  }

  if (token) {
    return (
      <form onSubmit={confirm} className="space-y-3">
        <h1 className="text-[24px] font-bold">كلمة مرور جديدة</h1>
        <PasswordField
          id="reset-password"
          label="كلمة المرور الجديدة"
          value={password}
          autoComplete="new-password"
          hint="٨ حروف على الأقل."
          onChange={(event) => { setPassword(event.target.value); setMessage(""); }}
        />
        {message && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{message}</p>}
        <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ الحفظ…" : "حفظ كلمة المرور"}</button>
      </form>
    );
  }

  return (
    <form onSubmit={request} className="space-y-3">
      <h1 className="text-[24px] font-bold">إعادة تعيين كلمة المرور</h1>
      <p className="text-[14px] leading-7 text-[#545454]">اكتب بريدك الإلكتروني، ولو عنده حساب هنبعتلك رابط لتعيين كلمة مرور جديدة.</p>
      <label className="block text-[13px] font-semibold">
        البريد الإلكتروني
        <input className={input} type="email" dir="ltr" autoComplete="email" value={email}
          onChange={(event) => { setEmail(event.target.value); setMessage(""); setSent(false); }} />
      </label>
      {sent && <p className="rounded-xl bg-[#EFF6FF] px-4 py-3 text-[13px] font-bold text-[#1D4ED8]">لو البريد عنده حساب، وصلك رابط إعادة التعيين.</p>}
      {message && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{message}</p>}
      <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ الإرسال…" : "أرسل رابط إعادة التعيين"}</button>
      <a href="/account" className="block text-center text-[13px] text-[#1D4ED8] underline">رجوع لتسجيل الدخول</a>
    </form>
  );
}
