"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, UserRound } from "@/components/icons-extra";

// شيت الحساب في المرحلة صفر: الشكل بس. مفيش تسجيل دخول حقيقي لسه،
// وبنقولها للعميل بصراحة بدل ما نديله زرار مش شغال.
export default function AccountSheet({ open, onClose }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  const rows = [
    { key: "login", label: "تسجيل الدخول", hint: "قريباً" },
    { key: "signup", label: "إنشاء حساب", hint: "قريباً" },
    { key: "orders", label: "طلباتي", hint: "بعد تفعيل الحسابات" },
  ];

  return createPortal((
    <div className="fixed inset-0 z-[10000]" dir="rtl">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true"></div>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="الحساب"
        className="absolute inset-x-0 bottom-0 bg-white rounded-t-3xl md:inset-x-auto md:left-1/2 md:-translate-x-1/2 md:bottom-8 md:w-[420px] md:rounded-3xl shadow-xl"
      >
        <div className="flex items-center justify-between px-5 pt-5">
          <h2 className="text-[17px] font-bold text-[#1A1A1A]">الحساب</h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="p-2 -m-2 text-black/60 hover:text-[#1A1A1A]">
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>

        <div className="px-5 pt-4 pb-2 flex items-center gap-3">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#F5F2EE] text-[#1A1A1A]">
            <UserRound size={22} strokeWidth={1.5} />
          </span>
          <div>
            <p className="text-[15px] font-semibold text-[#1A1A1A]">حسابك في ويند</p>
            <p className="text-[12px] text-black/50 mt-0.5">بيوصل طلباتك وعنوانك وسلتك في مكان واحد</p>
          </div>
        </div>

        <ul className="px-3 pb-2">
          {rows.map((row) => (
            <li key={row.key}>
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="w-full flex items-center justify-between rounded-xl px-3 py-3 text-right text-[15px] text-black/40 cursor-not-allowed"
              >
                <span>{row.label}</span>
                <span className="text-[11px] rounded-full bg-[#F5F2EE] px-2 py-1 text-black/50">{row.hint}</span>
              </button>
            </li>
          ))}
        </ul>

        <p className="px-5 pb-6 pt-1 text-[12px] leading-6 text-black/50">
          الحسابات بتفتح في المرحلة الجاية. لحد ساعتها الشراء كضيف شغال زي ما هو، وطلبك بيوصل عادي.
        </p>
      </div>
    </div>
  ), document.body);
}
