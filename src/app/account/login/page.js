"use client";

// ============================================
// 🔑 صفحة دخول الحساب (أبسط شكل)
// ============================================
//
// خطوتين: رقم الهاتف → كود واتساب. مفيش أي شيء تاني في الشريحة دي.
// كل النصوص فصحى، ومفيش أي عرض للكود في الواجهة.

import { useState } from "react";

const MESSAGES = {
  invalid_phone: "رقم الهاتف غير صحيح.",
  send_failed: "تعذّر إرسال الكود الآن. يُرجى المحاولة بعد قليل.",
  resend_wait: "يمكنك طلب كود جديد بعد دقيقة من الإرسال السابق.",
  phone_hourly: "تم طلب أكواد كثيرة لهذا الرقم. يُرجى المحاولة بعد قليل.",
  ip_hourly: "تم طلب أكواد كثيرة من هذا الجهاز. يُرجى المحاولة بعد قليل.",
  daily_ceiling: "خدمة الأكواد غير متاحة الآن. يُرجى المحاولة لاحقًا.",
  accounts_disabled: "الحسابات غير متاحة الآن.",
  invalid_code: "الكود غير صحيح.",
  code_expired: "انتهت صلاحية الكود. اطلب كودًا جديدًا.",
  too_many_attempts: "محاولات كثيرة. اطلب كودًا جديدًا.",
  unauthorized: "الجلسة غير صالحة. يُرجى إعادة التحقق.",
  default: "تعذّر إتمام العملية الآن. يُرجى المحاولة بعد قليل.",
};

export default function AccountLoginPage() {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState("phone");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function requestCode(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/account/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) {
        setStep("code");
        setMessage("تم إرسال كود التحقق على واتساب.");
      } else {
        setMessage(MESSAGES[result?.error] || MESSAGES.default);
      }
    } catch {
      setMessage(MESSAGES.default);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/account/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, code }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) {
        window.location.href = "/account";
        return;
      }
      setMessage(MESSAGES[result?.error] || MESSAGES.default);
    } catch {
      setMessage(MESSAGES.default);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-4 py-16" dir="rtl">
      <h1 className="mb-2 text-xl font-black text-[#111]">الدخول إلى الحساب</h1>
      <p className="mb-8 text-[13px] text-[#666]">سنرسل كود تحقق على واتساب إلى رقم هاتفك.</p>

      {step === "phone" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <label className="block text-[13px] font-bold text-[#111]" htmlFor="account-phone">
            رقم الهاتف
          </label>
          <input
            id="account-phone"
            name="phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            dir="ltr"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="01xxxxxxxxx"
            className="w-full rounded-xl border border-[#E0E0E0] px-4 py-3 text-[15px] outline-none focus:border-[#111]"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[#111] px-4 py-3 text-[14px] font-black text-white disabled:opacity-60"
          >
            {busy ? "جارٍ الإرسال…" : "أرسل كود التحقق"}
          </button>
        </form>
      ) : (
        <form onSubmit={verifyCode} className="space-y-4">
          <label className="block text-[13px] font-bold text-[#111]" htmlFor="account-code">
            كود التحقق
          </label>
          <input
            id="account-code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            dir="ltr"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="000000"
            className="w-full rounded-xl border border-[#E0E0E0] px-4 py-3 text-center text-[20px] tracking-[0.4em] outline-none focus:border-[#111]"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[#111] px-4 py-3 text-[14px] font-black text-white disabled:opacity-60"
          >
            {busy ? "جارٍ التحقق…" : "تحقق"}
          </button>
          <button
            type="button"
            onClick={() => { setStep("phone"); setCode(""); setMessage(""); }}
            className="w-full text-[12px] font-bold text-[#666] underline"
          >
            تغيير رقم الهاتف
          </button>
        </form>
      )}

      {message ? (
        <p role="status" className="mt-6 text-[13px] font-bold text-[#B23B3B]">{message}</p>
      ) : null}
    </main>
  );
}
