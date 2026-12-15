import HomeSectionsClient from "@/components/HomeSectionsClient";
import GuidesSection from "@/components/guides/GuidesSection";
import { getGuidesData } from "@/lib/guidesServer";

// الصفحة الرئيسية server component عشان قسم «دليل الشراء» يتّرسم في الـHTML.
// الأقسام التفاعلية زي ما هي جوه HomeSectionsClient (client + ssr:false)،
// وقسم الدليل آخر حاجة في الصفحة، قبل الفوتر مباشرة.
// قراءة واحدة لكولكشن guides لكل رندر (getGuidesData) — الأدلة والقسم معًا.
export const revalidate = 3600;

export default async function Home() {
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
    <>
      <HomeSectionsClient />
      <GuidesSection guides={cards} section={section} />
    </>
  );
}
