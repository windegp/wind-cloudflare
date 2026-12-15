"use client";
import React, { useState } from "react";
import Link from "next/link";

// كروت «دليل الشراء» في الرئيسية: 3 مواضيع في الصفحة، وأسهم تنقل صغيرة
// تحت الكروت (شيفرون من غير صناديق) مع مؤشر صفحات، لو المواضيع زادت عن 3.
// البيانات الواصلة هنا عناوين ومقتطفات وصور فقط — نصوص الأدلة على السيرفر.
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
          <Link
            key={guide.slug}
            href={`/guides/${guide.slug}`}
            className="relative block overflow-hidden bg-[#111111] group"
          >
            <picture>
              {guide.imageDesktop && (
                <source media="(min-width: 768px)" srcSet={guide.imageDesktop} />
              )}
              <img
                src={guide.imageMobile || guide.imageDesktop || guide.image}
                alt={guide.title}
                loading="lazy"
                className="w-full h-[250px] md:h-[300px] object-cover opacity-90 transition-opacity duration-300 group-hover:opacity-100"
              />
            </picture>
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white px-4 pb-4 pt-14">
              <h3 className="text-[17px] font-bold font-cairo leading-snug">{guide.title}</h3>
              <p className="text-[#E5E5E5] text-[12.5px] leading-[1.7] font-tajawal mt-1.5 line-clamp-2">
                {guide.excerpt}
              </p>
              <span className="inline-block mt-3 bg-white text-[#1A1A1A] text-xs font-bold px-[18px] py-2">
                قراءة الدليل
              </span>
            </div>
          </Link>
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
