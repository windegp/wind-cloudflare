import { getGuidesSection, getPublishedGuides } from "@/lib/guidesServer";
import GuidesPager from "@/components/guides/GuidesPager";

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

export default async function GuidesPage() {
  const [guides, section] = await Promise.all([
    getPublishedGuides(),
    getGuidesSection(),
  ]);
  const cards = guides.map(
    ({ slug, title, excerpt, image, imageMobile, imageDesktop }) => ({
      slug,
      title,
      excerpt,
      image,
      imageMobile,
      imageDesktop,
    }),
  );
  return (
    <main className="bg-white min-h-screen">
      <div className="max-w-6xl mx-auto px-4 md:px-8 py-10 md:py-14">
        <div className="flex items-center justify-between gap-3 border-b-2 border-[#1A1A1A] pb-3 mb-4">
          <h1 className="text-[#1A1A1A] text-xl font-bold font-cairo">{section.title}</h1>
          {section.subtitle && (
            <span className="text-[#888888] text-[11px] font-tajawal">{section.subtitle}</span>
          )}
        </div>
        <GuidesPager guides={cards} />
      </div>
    </main>
  );
}
