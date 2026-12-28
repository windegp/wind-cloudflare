"use client";

// ============================================
// ☎️ لوحة تأكيد رقم الهاتف — خطوة لوحدها
// ============================================
//
// مفيش فيها غير: خانة الرقم، «أرسل الكود»، وبعدها خانة الكود و«تأكيد».
// لا حقول ملف، ولا زر جوجل، ولا رابط تسجيل — دول بتوع الزائر الجديد وحده.
// الفورم الكامل ما بيظهرش غير بعد ما الكود يتأكد.

import React, { useState } from "react";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";

const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 text-[14px] outline-none focus:border-[#1D4ED8]";
const primary = "flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 text-[15px] font-bold text-white disabled:opacity-60";
const secondary = "flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[#D9D9D9] bg-white px-4 text-[15px] font-bold text-[#1F2937] disabled:opacity-60";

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
  default: "تعذّر إتمام العملية. يُرجى المحاولة مرة أخرى.",
};

export default function PhoneVerifyPanel({ initialPhone = "", email = "", onDone = null, onCancel = null }) {
  const [phone, setPhone] = useState(normalizeEgyptMobile(initialPhone) || initialPhone || "");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function requestCode(event) {
    if (event) event.preventDefault();
    setMessage("");
    const local = normalizeEgyptMobile(phone);
    if (!local) { setMessage(MESSAGES.invalid_phone); return; }
    if (phone !== local) setPhone(local);
    setBusy(true);
    try {
      const response = await fetch("/api/account/otp/request", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: local }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) setSentTo(local);
      else setMessage(MESSAGES[result?.error] || MESSAGES.send_failed);
    } catch { setMessage(MESSAGES.send_failed); }
    setBusy(false);
  }

  async function confirm(event) {
    event.preventDefault();
    setMessage("");
    const digits = String(code || "").replace(/\D/g, "");
    if (digits.length < 4) { setMessage(MESSAGES.invalid_code); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/account/otp/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: sentTo || normalizeEgyptMobile(phone), code: digits, email }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) {
        // التأكيد نجح: بعدها بس يظهر الفورم الكامل.
        if (onDone) onDone();
        else window.location.reload();
        return;
      }
      setMessage(MESSAGES[result?.error] || MESSAGES.default);
    } catch { setMessage(MESSAGES.default); }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-[20px] font-bold">تأكيد رقم الهاتف</h2>
        <p className="mt-1 text-[13px] leading-7 text-[#545454]">أكّد رقمك بكود واتساب، وبعدها تظهر طلباتك.</p>
      </div>
      <form onSubmit={sentTo ? confirm : requestCode} className="space-y-3">
        <label className="block text-[13px] font-semibold">
          رقم الهاتف
          <input
            className={input}
            type="tel"
            inputMode="numeric"
            dir="ltr"
            autoComplete="tel"
            value={phone}
            readOnly={Boolean(sentTo)}
            onChange={(event) => { setPhone(event.target.value); setMessage(""); }}
          />
        </label>
        {sentTo ? (
          <>
            <p className="text-[13px] text-[#545454]">بعتنالك كود على واتساب. اكتبه هنا.</p>
            <label className="block text-[13px] font-semibold">
              كود التحقق
              <input
                className={input}
                inputMode="numeric"
                dir="ltr"
                value={code}
                onChange={(event) => { setCode(event.target.value); setMessage(""); }}
                aria-label="كود التحقق"
              />
            </label>
            {message && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{message}</p>}
            <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ التحقق…" : "تأكيد"}</button>
            <button type="button" disabled={busy} onClick={() => { setSentTo(""); setCode(""); setMessage(""); }} className={secondary}>إعادة إرسال الكود</button>
          </>
        ) : (
          <>
            {message && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{message}</p>}
            <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ الإرسال…" : "أرسل الكود"}</button>
          </>
        )}
        {onCancel ? (
          <button type="button" onClick={onCancel} className="w-full py-2 text-[13px] text-[#1D4ED8] underline">رجوع</button>
        ) : null}
      </form>
    </div>
  );
}
