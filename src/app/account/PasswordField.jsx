"use client";

// ============================================
// 🔒 خانة كلمة المرور — مع أيقونة إظهار/إخفاء
// ============================================
//
// أيقونة العين جوّا الخانة بتقلب النوع بين password و text، والـaria-label
// بيتغيّر معاها («إظهار كلمة المرور» / «إخفاء كلمة المرور») — والزرار معلّم
// بـaria-pressed عشان قارئ الشاشة يعرف الحالة.

import React, { useState } from "react";

const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 pl-11 text-[14px] outline-none focus:border-[#1D4ED8]";

export default function PasswordField({
  id = "password",
  label = "كلمة المرور",
  value = "",
  onChange = () => {},
  autoComplete = "current-password",
  hint = "",
  name = "password",
}) {
  const [shown, setShown] = useState(false);
  return (
    <label className="block text-[13px] font-semibold" htmlFor={id}>
      {label}
      <span className="relative block">
        <input
          id={id}
          name={name}
          className={input}
          type={shown ? "text" : "password"}
          dir="ltr"
          autoComplete={autoComplete}
          value={value}
          onChange={onChange}
        />
        <button
          type="button"
          onClick={() => setShown((prev) => !prev)}
          aria-label={shown ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
          aria-pressed={shown}
          aria-controls={id}
          className="absolute inset-y-0 left-0 flex w-11 items-center justify-center rounded-l-[10px] text-[#6B7280] transition hover:text-[#1D4ED8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          {shown ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 3l18 18" />
              <path d="M10.6 10.6a2 2 0 002.8 2.8" />
              <path d="M9.9 5.2A9.7 9.7 0 0112 5c5 0 9 4.5 9 7a11 11 0 01-2.4 3.4" />
              <path d="M6.6 6.7A12.3 12.3 0 003 12c0 2.5 4 7 9 7a9.9 9.9 0 004.2-.9" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
              <circle cx="12" cy="12" r="2.6" />
            </svg>
          )}
        </button>
      </span>
      {hint ? <span className="mt-1 block text-[12px] font-normal text-[#6B7280]">{hint}</span> : null}
    </label>
  );
}
