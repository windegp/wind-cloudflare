"use client";

// ============================================
// 🪟 هيكل منطقة الحساب — مطابق لموكاب المالك
// ============================================
//
// فوق: شعار الموقع نفسه (ملف الصورة، مش كلمة مكتوبة) وحرف الاسم في دايرة.
// وتحته تبويبان فقط: «الطلبات» و«الملف الشخصي»، والتبويب النشط بخط أسود
// وتحتية سوداء. مفيش تبويب ثالث ومفيش عناصر زيادة.

import React from "react";
import { useState } from "react";
import Icon from "./icons";

const TABS = [
  { key: "orders", label: "الطلبات", icon: "list" },
  { key: "profile", label: "الملف الشخصي", icon: "user" },
];

export default function AccountShell({ avatarLetter = "", initialTab = "", ordersTab = null, profileTab = null }) {
  const [tab, setTab] = useState(initialTab === "profile" ? "profile" : "orders");

  return (
    <div dir="rtl" className="mx-auto w-full max-w-[430px] bg-white text-[#111]">
      <div className="px-4 pt-4">
        <div className="flex items-center justify-between gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="WIND" className="h-7 w-auto" />
          <div
            aria-hidden="true"
            className="grid h-11 w-11 place-items-center rounded-full bg-[#F6F6F6] text-[15px] font-bold"
          >
            {avatarLetter}
          </div>
        </div>

        <div role="tablist" aria-label="أقسام الحساب" className="mt-4 grid grid-cols-2 border-b border-[#E8E8E8]">
          {TABS.map((entry) => {
            const active = tab === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(entry.key)}
                className={`flex min-h-[48px] items-center justify-center gap-2 border-b-2 ${
                  active ? "border-[#111] font-bold text-[#111]" : "border-transparent text-[#666]"
                }`}
              >
                <Icon name={entry.icon} />
                {entry.label}
              </button>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" className="px-4 pb-8 pt-4">
        {tab === "orders" ? ordersTab : profileTab}
      </div>
    </div>
  );
}
