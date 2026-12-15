"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DEFAULT_GUIDES } from "@/lib/guides";

// قسم أدلة الشراء في الصفحة الرئيسية. يبدأ بالمحتوى الافتراضي المعتمد
// ثم يحدّث العناوين من /api/guides لو عدّلها إسلام من الأدمن.
export default function GuidesSection() {
  const [guides, setGuides] = useState(() =>
    DEFAULT_GUIDES.filter((g) => g.published),
  );

  useEffect(() => {
    let cancelled = false;
    fetch("/api/guides")
      .then((res) => res.json())
      .then((result) => {
        if (!cancelled && result?.success && Array.isArray(result.data) && result.data.length) {
          setGuides(result.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!guides.length) return null;

  return (
    <section className="bg-white py-14 md:py-20" aria-label="أدلة الشراء">
      <div className="max-w-6xl mx-auto px-4 md:px-8">
        <div className="text-center mb-10">
          <h2 className="text-[#1A1A1A] text-2xl md:text-3xl font-bold font-cairo">أدلة الشراء</h2>
          <p className="text-[#666] mt-3 font-tajawal">
            إرشادات عملية تساعد على اختيار المقاس والخامة والقطعة المناسبة قبل الطلب.
          </p>
        </div>
        <div className="grid gap-5 md:grid-cols-3">
          {guides.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="block border border-[#EAEAEA] rounded-2xl p-6 hover:border-[#1A1A1A]/40 hover:shadow-md transition-all duration-300 bg-white"
            >
              <h3 className="text-[#1A1A1A] text-lg font-bold font-cairo mb-2">{guide.title}</h3>
              <p className="text-[#666] text-sm leading-relaxed font-tajawal line-clamp-3">
                {guide.excerpt}
              </p>
              <span className="inline-block mt-4 text-sm font-bold text-[#1A1A1A] underline underline-offset-4 decoration-[#1A1A1A]/30">
                قراءة الدليل
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
