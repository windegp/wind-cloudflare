import Link from "next/link";
import { guideImageObjectPosition } from "@/lib/guideImagePosition";

// كارت موضوع واحد في «دليل الشراء» — يُستخدم في الرئيسية (مع الـpager)
// وفي صفحة /guides (كل المواضيع في الـHTML). مفيش أي hooks هنا عشان
// يشتغل server component وclient component بنفس الشكل.
//
// لو موضوع اتخزن بدون صورة (بيانات قديمة قبل شرط الصورة) بنرسم كارت
// مقصود بلون الموقع بدل <img> فاضي أو صورة مكسورة.
export default function GuideCard({ guide }) {
  const desktop = guide.imageDesktop || guide.imageMobile || guide.image || "";
  const mobile = guide.imageMobile || desktop;

  return (
    <Link
      href={`/guides/${guide.slug}`}
      className="relative block overflow-hidden bg-[#111111] group"
    >
      {mobile ? (
        <picture>
          {desktop && <source media="(min-width: 768px)" srcSet={desktop} />}
          <img
            src={mobile}
            alt={guide.title}
            loading="lazy"
            style={{ objectPosition: guideImageObjectPosition(guide) }}
            className="w-full h-[250px] md:h-[300px] object-cover opacity-90 transition-opacity duration-300 group-hover:opacity-100"
          />
        </picture>
      ) : (
        <div
          className="w-full h-[250px] md:h-[300px] bg-[#111111] flex items-center justify-center"
          aria-hidden="true"
        >
          <span className="text-white/40 text-sm font-tajawal tracking-widest">WIND</span>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white px-4 pb-4 pt-14">
        <h3 className="text-[17px] font-bold font-cairo leading-snug">{guide.title}</h3>
        {guide.excerpt && (
          <p className="text-[#E5E5E5] text-[12.5px] leading-[1.7] font-tajawal mt-1.5 line-clamp-2">
            {guide.excerpt}
          </p>
        )}
        <span className="inline-block mt-3 bg-white text-[#1A1A1A] text-xs font-bold px-[18px] py-2">
          قراءة الدليل
        </span>
      </div>
    </Link>
  );
}
