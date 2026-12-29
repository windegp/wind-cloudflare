"use client";

// ============================================
// 📧 شاشة الدخول — بريد، ثم رمز ٦ أرقام
// ============================================
//
// الشاشة زي الموكاب بالحرف:
//   - الشعار بتاع الموقع نفسه (/logo.png)، مش كلمة مرسومة.
//   - «تسجيل الدخول»، وتحتها سطر واحد يوضّح إن الرمز بيوصل على البريد.
//   - خانة البريد وحدها، وفي آخر السطر (الشمال في RTL) سهم بيتحوّل من سهم
//     أسود بسيط إلى سهم أبيض داخل إطار أسود أول ما يتكتب حرف واحد.
//     مفيش زرار تحت الخانة، ومفيش حقل كلمة مرور.
//   - «أو» في سطر لوحدها، وتحتها زر Google الرسمي بنفس العرض.
//
// الخطوة التانية: ٦ خانات، و«تغيير» للرجوع، وإعادة إرسال بعدّاد.
// كل النصوص فصحى، والرموز (البريد/الرمز) LTR.

import React, { useCallback, useEffect, useRef, useState } from "react";
import GoogleSignInButton from "./login/GoogleSignInButton";

const MESSAGES = {
  invalid_email: "أدخل بريدًا إلكترونيًا صحيحًا.",
  send_failed: "تعذّر إرسال الرمز الآن. يُرجى المحاولة بعد قليل.",
  code_not_configured: "خدمة الرمز غير متاحة الآن. يُرجى المحاولة لاحقًا.",
  resend_wait: "يمكنك طلب رمز جديد بعد انتهاء العدّاد.",
  address_hourly: "طُلب عدد كبير من الرموز لهذا البريد. يُرجى المحاولة بعد قليل.",
  ip_hourly: "طُلب عدد كبير من الرموز من هذا الجهاز. يُرجى المحاولة بعد قليل.",
  daily_ceiling: "خدمة الرموز غير متاحة الآن. يُرجى المحاولة لاحقًا.",
  invalid_code: "الرمز غير صحيح.",
  code_expired: "انتهت صلاحية الرمز. اطلب رمزًا جديدًا.",
  too_many_attempts: "محاولات كثيرة. اطلب رمزًا جديدًا.",
  verify_unavailable: "تعذّر التحقق الآن. يُرجى المحاولة بعد قليل.",
  session_failed: "تعذّر بدء الجلسة. يُرجى المحاولة مرة أخرى.",
  google_failed: "تعذّر تسجيل الدخول بحساب Google. يُرجى المحاولة مرة أخرى.",
  default: "تعذّر إتمام العملية. يُرجى المحاولة مرة أخرى.",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * شكل سهم الإرسال جوّا خانة البريد:
 *   فاضي  → سهم أسود بسيط، بلا إطار (مش زرار باين).
 *   فيه نص → سهم أبيض داخل إطار أسود، ده الإشارة إنه ينفع يتداس.
 * الدالة مصدَّرة عشان تتختبر من غير تفاعل متصفح.
 */
export function arrowClass(filled) {
  return `absolute left-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg transition disabled:opacity-60 ${
    filled ? "bg-[#111] text-white" : "bg-transparent text-[#111]"
  }`;
}
const CODE_LENGTH = 6;
const SOURCE_STORAGE_KEY = "wind_signup_source";

/**
 * مصدر التسجيل: `?source=` في الرابط أولًا (روابط البانر/البوب أب)، ثم
 * ما حفظته اللعبة/الفوتر في نفس الجلسة، وإلا صفحة الحساب. السيرفر يتحقق
 * من القيمة بقائمة بيضاء، فأي قيمة غريبة ترجع للافتراضي.
 */
export function signupSourceFromLocation(search = "", stored = "") {
  const fromQuery = new URLSearchParams(String(search || "")).get("source");
  return String(fromQuery || stored || "account_page").trim().toLowerCase();
}

function currentSignupSource() {
  try {
    return signupSourceFromLocation(window.location.search, sessionStorage.getItem(SOURCE_STORAGE_KEY));
  } catch {
    return "account_page";
  }
}

/** سهم لليسار: نفس اتجاه القراءة في RTL، وهو اللي بيرسل. */
function ArrowIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

export default function EmailSignIn({ initialEmail = "" }) {
  const [step, setStep] = useState("email");
  // initialEmail للمعاينة والاختبار فقط (حالة «الخانة مليانة» في لقطة الشاشة).
  const [email, setEmail] = useState(String(initialEmail || ""));
  const [digits, setDigits] = useState(() => Array(CODE_LENGTH).fill(""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const boxes = useRef([]);
  const filled = email.trim().length > 0;
  const code = digits.join("");

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = setTimeout(() => setResendIn((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const requestCode = useCallback(async (address) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/email-code/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) {
        setResendIn(Number(result.resendAfterSeconds) || 60);
        return true;
      }
      setError(MESSAGES[result?.error] || MESSAGES.default);
      if (Number(result?.retryAfterSeconds) > 0) setResendIn(Number(result.retryAfterSeconds));
      return false;
    } catch {
      setError(MESSAGES.default);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  async function submitEmail(event) {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    if (!EMAIL_RE.test(address)) { setError(MESSAGES.invalid_email); return; }
    const sent = await requestCode(address);
    if (!sent) return;
    setEmail(address);
    setDigits(Array(CODE_LENGTH).fill(""));
    setStep("code");
    setError("");
    setTimeout(() => boxes.current[0]?.focus(), 0);
  }

  async function submitCode(value) {
    const candidate = String(value ?? code).replace(/\D/g, "");
    if (candidate.length !== CODE_LENGTH) { setError(MESSAGES.invalid_code); return; }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/email-code/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: candidate, source: currentSignupSource() }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { window.location.reload(); return; }
      setError(MESSAGES[result?.error] || MESSAGES.default);
      if (result?.error === "invalid_code" || result?.error === "code_expired" || result?.error === "too_many_attempts") {
        setDigits(Array(CODE_LENGTH).fill(""));
        boxes.current[0]?.focus();
      }
    } catch {
      setError(MESSAGES.default);
    }
    setBusy(false);
  }

  function setDigit(index, raw) {
    const clean = String(raw ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "");
    setError("");
    if (clean.length > 1) {
      // لصق رمز كامل في خانة واحدة: يتوزّع على الخانات.
      const next = Array(CODE_LENGTH).fill("");
      clean.slice(0, CODE_LENGTH).split("").forEach((char, offset) => { next[offset] = char; });
      setDigits(next);
      const filledTo = Math.min(clean.length, CODE_LENGTH) - 1;
      boxes.current[filledTo]?.focus();
      if (clean.length >= CODE_LENGTH) submitCode(next.join(""));
      return;
    }
    const next = [...digits];
    next[index] = clean;
    setDigits(next);
    if (clean && index < CODE_LENGTH - 1) boxes.current[index + 1]?.focus();
    if (next.every((digit) => digit)) submitCode(next.join(""));
  }

  function onKeyDown(event, index) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      boxes.current[index - 1]?.focus();
    }
  }

  function googleSignIn(credential) {
    setError("");
    fetch("/api/account/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential, source: currentSignupSource() }),
    })
      .then((response) => { if (response.ok) window.location.reload(); else setError(MESSAGES.google_failed); })
      .catch(() => setError(MESSAGES.google_failed));
  }

  return (
    <div dir="rtl" className="mx-auto w-full max-w-[430px] bg-white px-4 pb-8 pt-10 text-[#111]">
      {step === "email" ? (
        <>
          <h1 className="mt-6 text-[26px] font-bold leading-9">تسجيل الدخول</h1>
          <p className="mt-2 text-[14px] leading-7 text-[#666]">أدخل بريدك الإلكتروني وسنرسل إليك رمز تحقق.</p>

          <form onSubmit={submitEmail} noValidate>
            <label className="mt-4 block text-[13px] font-medium text-[#111]">
              البريد الإلكتروني
              <span className="relative mt-1 block">
                <input
                  type="email"
                  name="email"
                  dir="ltr"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={email}
                  onChange={(event) => { setEmail(event.target.value); setError(""); }}
                  aria-label="البريد الإلكتروني"
                  className="h-12 w-full rounded-xl border border-[#E8E8E8] bg-white pl-12 pr-4 text-right text-[15px] text-[#111] outline-none focus:border-[#111]"
                />
                {/* السهم: بسيط وهو فاضي، وأبيض داخل إطار أسود أول ما يتكتب حرف. */}
                <button
                  type="submit"
                  aria-label="متابعة"
                  disabled={busy}
                  className={arrowClass(filled)}
                >
                  <ArrowIcon />
                </button>
              </span>
            </label>
          </form>

          <p className="mt-6 text-center text-[14px] text-[#666]">أو</p>
          <div className="mt-3 w-full">
            <GoogleSignInButton onCredential={googleSignIn} />
          </div>
        </>
      ) : (
        <>
          <h1 className="mt-6 text-[26px] font-bold leading-9">أدخل الرمز</h1>
          <div className="mt-2 flex items-center justify-between gap-2">
            <p className="text-[14px] leading-7 text-[#666]">
              أُرسل إلى <span dir="ltr" className="inline-block text-[#111]">{email}</span>
            </p>
            <button
              type="button"
              onClick={() => { setStep("email"); setDigits(Array(CODE_LENGTH).fill("")); setError(""); }}
              className="min-h-[44px] shrink-0 px-2 text-[14px] font-semibold text-[#111] underline"
            >
              تغيير
            </button>
          </div>

          <div dir="ltr" className="mt-4 grid grid-cols-6 gap-2">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(element) => { boxes.current[index] = element; }}
                value={digit}
                onChange={(event) => setDigit(index, event.target.value)}
                onKeyDown={(event) => onKeyDown(event, index)}
                inputMode="numeric"
                autoComplete={index === 0 ? "one-time-code" : "off"}
                maxLength={CODE_LENGTH}
                aria-label={`الرقم ${index + 1}`}
                className="h-14 w-full min-w-0 rounded-xl border border-[#E8E8E8] bg-white text-center text-[22px] tabular-nums text-[#111] outline-none focus:border-[#111]"
              />
            ))}
          </div>

          <p className="mt-4 text-center text-[13px] text-[#666]" role="status">
            {busy ? "جارٍ التحقق…" : "الرمز صالح لعشر دقائق، ويُستخدم مرة واحدة."}
          </p>

          <div className="mt-3 text-center">
            {resendIn > 0 ? (
              <p className="text-[13px] text-[#666]">إعادة الإرسال بعد {resendIn} ثانية</p>
            ) : (
              <button
                type="button"
                onClick={() => requestCode(email)}
                disabled={busy}
                className="min-h-[44px] px-2 text-[14px] font-semibold text-[#111] underline disabled:opacity-60"
              >
                إعادة إرسال الرمز
              </button>
            )}
          </div>
        </>
      )}

      {error ? (
        <p role="alert" className="mt-4 rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{error}</p>
      ) : null}

      <footer className="mt-10 flex justify-center gap-6 text-[13px] text-[#111]">
        <a href="/policies/privacy-policy" className="underline underline-offset-4">سياسة الخصوصية</a>
        <a href="/policies/terms-of-service" className="underline underline-offset-4">شروط الخدمة</a>
      </footer>
    </div>
  );
}
