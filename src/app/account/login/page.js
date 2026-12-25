"use client";

// ============================================
// 🔑 صفحة دخول الحساب (أبسط شكل)
// ============================================
//
// خطوتين: رقم الهاتف → كود واتساب، مع إعادة إرسال بعدّاد.
// - كل رسالة ليها نوع: success أو error، وليها ستايل مستقل.
// - العدّاد بيتشغّل من 60 ثانية، وبيتصحّح من retryAfterSeconds اللي
//   السيرفر بيرجّعه لو الطلب سبق الميعاد — والسيرفر هو الحكم في الآخر.
// - مفيش أي عرض للكود في الواجهة.

import { useCallback, useEffect, useRef, useState } from "react";
import GoogleSignInButton from "./GoogleSignInButton";

const RESEND_COOLDOWN_SECONDS = 60;

const MESSAGES = {
  invalid_phone: "رقم الهاتف غير صحيح.",
  send_failed: "تعذّر إرسال الكود الآن. يُرجى المحاولة بعد قليل.",
  resend_wait: "يمكنك طلب كود جديد بعد انتهاء العدّاد.",
  phone_hourly: "تم طلب أكواد كثيرة لهذا الرقم. يُرجى المحاولة بعد قليل.",
  ip_hourly: "تم طلب أكواد كثيرة من هذا الجهاز. يُرجى المحاولة بعد قليل.",
  daily_ceiling: "خدمة الأكواد غير متاحة الآن. يُرجى المحاولة لاحقًا.",
  accounts_disabled: "الحسابات غير متاحة الآن.",
  invalid_code: "الكود غير صحيح.",
  code_expired: "انتهت صلاحية الكود. اطلب كودًا جديدًا.",
  too_many_attempts: "محاولات كثيرة. اطلب كودًا جديدًا.",
  verify_unavailable: "تعذّر التحقق الآن. يُرجى المحاولة بعد قليل.",
  unauthorized: "الجلسة غير صالحة. يُرجى إعادة التحقق.",
  default: "تعذّر إتمام العملية الآن. يُرجى المحاولة بعد قليل.",
};

export default function AccountLoginPage() {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState("phone");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { kind: "success" | "error", text }
  const [cooldown, setCooldown] = useState(0);
  const timerRef = useRef(null);

  const startCooldown = useCallback((seconds) => {
    const value = Number.isFinite(Number(seconds)) && Number(seconds) > 0
      ? Math.ceil(Number(seconds))
      : RESEND_COOLDOWN_SECONDS;
    setCooldown(value);
  }, []);

  useEffect(() => {
    if (cooldown <= 0) {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      return undefined;
    }
    if (timerRef.current) return undefined;
    timerRef.current = setInterval(() => {
      setCooldown((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [cooldown]);

  const sendCode = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/account/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) {
        setStep("code");
        setMessage({ kind: "success", text: "تم إرسال كود التحقق عبر واتساب." });
        startCooldown(RESEND_COOLDOWN_SECONDS);
        return true;
      }
      // السيرفر بيرجّع المتبقي بالثواني لو الطلب سبق العدّاد: نصدّقه.
      if (result?.error === "resend_wait" && result?.retryAfterSeconds) {
        startCooldown(result.retryAfterSeconds);
      }
      setMessage({ kind: "error", text: MESSAGES[result?.error] || MESSAGES.default });
      return false;
    } catch {
      setMessage({ kind: "error", text: MESSAGES.default });
      return false;
    } finally {
      setBusy(false);
    }
  }, [phone, startCooldown]);

  async function signInWithGoogle(credential) {
    setMessage(null);
    try {
      const response = await fetch("/api/account/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { window.location.href = "/account"; return; }
      setMessage({ kind: "error", text: MESSAGES[result?.error] || MESSAGES.default });
    } catch {
      setMessage({ kind: "error", text: MESSAGES.default });
    }
  }

  async function requestCode(event) {
    event.preventDefault();
    if (busy) return;
    await sendCode();
  }

  async function resendCode() {
    if (busy || cooldown > 0) return;
    await sendCode();
  }

  async function verifyCode(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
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
      setMessage({ kind: "error", text: MESSAGES[result?.error] || MESSAGES.default });
    } catch {
      setMessage({ kind: "error", text: MESSAGES.default });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-4 py-16" dir="rtl">
      <h1 className="mb-2 text-[24px] font-bold text-[#1F2937]">سجّل الدخول إلى حسابك</h1>
      <p className="mb-8 text-[13px] text-[#666]">تابع طلباتك، واطلب بسرعة في المرة القادمة دون إعادة كتابة عنوانك.</p>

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
            className="w-full rounded-xl bg-[#1D4ED8] px-4 py-3 text-[15px] font-bold text-white disabled:opacity-60"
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
            className="w-full rounded-xl bg-[#1D4ED8] px-4 py-3 text-[15px] font-bold text-white disabled:opacity-60"
          >
            {busy ? "جارٍ التحقق…" : "تحقق"}
          </button>

          <button
            type="button"
            onClick={resendCode}
            disabled={busy || cooldown > 0}
            className="w-full rounded-xl border border-[#E0E0E0] px-4 py-3 text-[13px] font-black text-[#111] disabled:cursor-default disabled:border-[#EFEFEF] disabled:text-[#AAA]"
          >
            {cooldown > 0 ? `إعادة إرسال الكود بعد ${cooldown} ثانية` : "إعادة إرسال الكود"}
          </button>

          <button
            type="button"
            onClick={() => { setStep("phone"); setCode(""); setMessage(null); setCooldown(0); }}
            className="w-full text-[12px] font-bold text-[#666] underline"
          >
            تغيير رقم الهاتف
          </button>
        </form>
      )}

      {message ? (
        <p
          role="status"
          aria-live="polite"
          className={
            message.kind === "success"
              ? "mt-6 rounded-xl bg-[#EAF7EF] px-4 py-3 text-[13px] font-bold text-[#1D7A46]"
              : "mt-6 rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]"
          }
        >
          {message.text}
        </p>
      ) : null}

      {step === "phone" ? <GoogleSignInButton onCredential={signInWithGoogle} /> : null}
      <p className="mt-6 text-center text-[12px] leading-7 text-[#6B7280]">
        بالمتابعة فأنت توافق على <a className="text-[#1D4ED8] underline" href="/policies/privacy-policy">سياسة الخصوصية</a>.
      </p>
    </main>
  );
}
