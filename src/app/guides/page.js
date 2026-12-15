import Link from "next/link";
import { getPublishedGuides } from "@/lib/guidesServer";

export const revalidate = 3600;

export const metadata = {
  title: "أدلة الشراء | WIND Shopping",
  description:
    "أدلة عملية من WIND Shopping لاختيار المقاس المناسب حسب الوزن، والفرق بين الميلتون والتريكو والجوخ، وكيفية اختيار بوليرو طويل مناسب.",
  alternates: { canonical: "https://windeg.com/guides" },
  openGraph: {
    title: "أدلة الشراء | WIND Shopping",
    description:
      "أدلة عملية لاختيار المقاس والخامة والقطعة المناسبة قبل الطلب من WIND Shopping.",
    url: "https://windeg.com/guides",
    type: "website",
  },
};

export default async function GuidesPage() {
  const guides = await getPublishedGuides();
  return (
    <main className="bg-white min-h-screen">
      <div className="max-w-6xl mx-auto px-4 md:px-8 py-14 md:py-20">
        <h1 className="text-[#1A1A1A] text-3xl md:text-4xl font-bold font-cairo text-center">
          أدلة الشراء
        </h1>
        <p className="text-[#666] text-center mt-4 font-tajawal max-w-2xl mx-auto leading-relaxed">
          إرشادات عملية تساعد على اختيار المقاس والخامة والقطعة المناسبة قبل الطلب،
          مع الرجوع دائمًا إلى مواصفات كل منتج في صفحته.
        </p>
        <div className="grid gap-5 md:grid-cols-3 mt-12">
          {guides.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="block border border-[#EAEAEA] rounded-2xl p-6 hover:border-[#1A1A1A]/40 hover:shadow-md transition-all duration-300 bg-white"
            >
              <h2 className="text-[#1A1A1A] text-lg font-bold font-cairo mb-2">{guide.title}</h2>
              <p className="text-[#666] text-sm leading-relaxed font-tajawal line-clamp-4">
                {guide.excerpt}
              </p>
              <span className="inline-block mt-4 text-sm font-bold text-[#1A1A1A] underline underline-offset-4 decoration-[#1A1A1A]/30">
                قراءة الدليل
              </span>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
