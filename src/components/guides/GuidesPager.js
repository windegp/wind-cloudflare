"use client";
import React, { useState } from "react";
import GuideCard from "./GuideCard";

// كروت «دليل الشراء» في الرئيسية: 3 مواضيع في الصفحة، وأسهم تنقل صغيرة
// تحت الكروت (شيفرون من غير صناديق) مع مؤشر صفحات، لو المواضيع زادت عن 3.
// البيانات الواصلة هنا عناوين ومقتطفات وصور فقط — نصوص الأدلة على السيرفر.
// صفحة /guides ما بتستخدمش الـpager: بترسم كل المواضيع في الـHTML.
const PAGE_SIZE = 3;

function Chevron({ direction }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="square"
      aria-hidden="true"
    >
      <path d={direction === "next" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

export default function GuidesPager({ guides = [] }) {
  const pageCount = Math.max(1, Math.ceil(guides.length / PAGE_SIZE));
  const [page, setPage] = useState(0);
  const visible = guides.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  return (
    <>
      <div className="grid gap-3.5 md:grid-cols-3">
        {visible.map((guide) => (
          <GuideCard key={guide.slug} guide={guide} />
        ))}
      </div>

      {pageCount > 1 && (
        <div className="flex items-center justify-center gap-[18px] mt-[18px]">
          <button
            type="button"
            aria-label="المواضيع السابقة"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="text-[#1A1A1A] disabled:opacity-30"
          >
            <Chevron direction="prev" />
          </button>
          <span className="flex gap-1.5" aria-hidden="true">
            {Array.from({ length: pageCount }).map((_, i) => (
              <span
                key={i}
                className={`block w-[18px] h-[3px] ${i === page ? "bg-[#1A1A1A]" : "bg-[#DDDDDD]"}`}
              />
            ))}
          </span>
          <button
            type="button"
            aria-label="المواضيع التالية"
            disabled={page >= pageCount - 1}
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            className="text-[#1A1A1A] disabled:opacity-30"
          >
            <Chevron direction="next" />
          </button>
        </div>
      )}
    </>
  );
}
