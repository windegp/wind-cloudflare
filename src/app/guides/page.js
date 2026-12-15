import { getGuidesData } from "@/lib/guidesServer";
import GuideCard from "@/components/guides/GuideCard";

export const revalidate = 3600;

export const metadata = {
  title: "دليل الشراء | WIND Shopping",
  description:
    "مواضيع عملية من WIND Shopping لاختيار المقاس المناسب حسب الوزن، والفرق بين الميلتون والتريكو والجوخ، وكيفية اختيار بوليرو طويل مناسب.",
  alternates: { canonical: "https://windeg.com/guides" },
  openGraph: {
    title: "دليل الشراء | WIND Shopping",
    description:
      "مواضيع عملية لاختيار المقاس والخامة والقطعة المناسبة من WIND Shopping.",
    url: "https://windeg.com/guides",
    type: "website",
  },
};

// صفحة القائمة: كل موضوع منشور بيتّرسم هنا على السيرفر (مش أول 3 بس)،
// عشان كل موضوع يبقى موجود في الـHTML وقابل للفهرسة. الـpager في الرئيسية بس.
export default async function GuidesPage() {
  const { guides, section } = await getGuidesData();
  const cards = guides
    .filter((guide) => guide.published)
    .map(({ slug, title, excerpt, image, imageMobile, imageDesktop, imagePositionY }) => ({
      slug,
      title,
      excerpt,
      image,
      imageMobile,
      imageDesktop,
      imagePositionY,
    }));

  return (
    <main className="bg-white">
      <div className="max-w-6xl mx-auto px-4 md:px-8 py-10 md:py-14">
        <div className="flex items-center justify-between gap-3 bg-[#E9E9E9] px-4 md:px-[18px] py-4 mb-4">
          <h1 className="text-[#1A1A1A] text-xl font-bold font-cairo">{section.title}</h1>
          {section.subtitle && (
            <span className="text-[#777777] text-[11px] font-tajawal">{section.subtitle}</span>
          )}
        </div>
        <div className="grid gap-3.5 md:grid-cols-3">
          {cards.map((guide) => (
            <GuideCard key={guide.slug} guide={guide} />
          ))}
        </div>
      </div>
    </main>
  );
}
