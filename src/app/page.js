import HomeSectionsClient from "@/components/HomeSectionsClient";
import GuidesSection from "@/components/guides/GuidesSection";
import { getPublishedGuides } from "@/lib/guidesServer";

// الصفحة الرئيسية بقت server component عشان قسم أدلة الشراء يتّرسم في الـHTML.
// الأقسام التفاعلية زي ما هي جوه HomeSectionsClient (client + ssr:false).
export const revalidate = 3600;

export default async function Home() {
  const guides = await getPublishedGuides();
  const cards = guides.map(({ slug, title, excerpt }) => ({ slug, title, excerpt }));

  return (
    <>
      <HomeSectionsClient />
      <GuidesSection guides={cards} />
    </>
  );
}
