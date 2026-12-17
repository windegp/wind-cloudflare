import Link from "next/link";
import { notFound } from "next/navigation";
import { getGuidesData } from "@/lib/guidesServer";
import GuideBody from "@/components/guides/GuideBody";
import { guideImageObjectPosition } from "@/lib/guideImagePosition";

export const revalidate = 3600;

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const { guides } = await getGuidesData();
  const guide = guides.find((item) => item.slug === slug) || null;
  if (!guide || !guide.published) {
    return { title: "الدليل غير موجود | WIND", robots: { index: false, follow: false } };
  }
  const url = `https://windeg.com/guides/${guide.slug}`;
  return {
    title: guide.seoTitle,
    description: guide.seoDescription,
    alternates: { canonical: url },
    openGraph: {
      title: guide.seoTitle,
      description: guide.seoDescription,
      url,
      type: "article",
      ...(guide.image ? { images: [{ url: guide.image }] } : {}),
    },
  };
}

export default async function GuidePage({ params }) {
  const { slug } = await params;
  // نفس إعدادات قسم «دليل الشراء» اللي الرئيسية و/guides بيقروا منها،
  // فالعنوان والعنوان الفرعي بيتحكموا من الأدمن في كل مكان.
  const { guides, section } = await getGuidesData();
  const guide = guides.find((item) => item.slug === slug) || null;
  if (!guide || !guide.published) notFound();

  const others = guides.filter((item) => item.published && item.slug !== guide.slug);
  const relatedTitle = section?.title || "دليل الشراء";
  const relatedSubtitle = section?.subtitle ?? "موضوعات قد تساعدك";
  const url = `https://windeg.com/guides/${guide.slug}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: guide.title,
    description: guide.seoDescription,
    inLanguage: "ar",
    mainEntityOfPage: url,
    ...(guide.image ? { image: [guide.image] } : {}),
    author: { "@type": "Organization", name: "WIND Shopping" },
    publisher: { "@type": "Organization", name: "WIND Shopping" },
    ...(guide.publishedAt ? { datePublished: guide.publishedAt } : {}),
    dateModified: guide.updatedAt || guide.publishedAt,
  };
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "الرئيسية", item: "https://windeg.com" },
      { "@type": "ListItem", position: 2, name: "دليل الشراء", item: "https://windeg.com/guides" },
      { "@type": "ListItem", position: 3, name: guide.title, item: url },
    ],
  };

  return (
    <main className="bg-white min-h-screen">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd).replace(/</g, "\\u003c") }}
      />
      <header className="relative bg-[#111111]">
        <picture>
          {guide.imageDesktop && (
            <source media="(min-width: 768px)" srcSet={guide.imageDesktop} />
          )}
          <img
            src={guide.imageMobile || guide.imageDesktop || guide.image}
            alt={guide.title}
            style={{ objectPosition: guideImageObjectPosition(guide) }}
            className="w-full h-[340px] md:h-[440px] object-cover opacity-90"
          />
        </picture>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white">
          <div className="max-w-3xl mx-auto px-4 md:px-8 pb-8 pt-24">
            <nav className="text-[11px] font-bold font-tajawal mb-3" aria-label="مسار التنقل">
              <Link href="/guides" className="hover:underline underline-offset-4">
                دليل الشراء
              </Link>
            </nav>
            <h1 className="text-2xl md:text-4xl font-bold font-cairo leading-snug">
              {guide.title}
            </h1>
            <p className="text-[#E5E5E5] text-sm md:text-base leading-[1.85] font-tajawal mt-3 line-clamp-3">
              {guide.excerpt}
            </p>
          </div>
        </div>
      </header>
      <article className="max-w-3xl mx-auto px-4 md:px-8 py-10 md:py-14">
        <GuideBody body={guide.body} />

        <div className="mt-14 pt-8 border-t-2 border-[#1A1A1A] text-center">
          <Link
            href="/collections/shop-all"
            className="inline-block bg-[#1A1A1A] text-white text-sm font-bold px-10 py-3.5 hover:bg-black transition-colors"
          >
            تصفح المنتجات
          </Link>
        </div>

        {others.length > 0 && (
          <section className="mt-14" aria-label="مواضيع أخرى">
            <div className="flex items-center justify-between gap-3 bg-[#E9E9E9] px-4 md:px-[18px] py-4 mb-4">
              <h2 className="text-[#1A1A1A] text-xl font-bold font-cairo">{relatedTitle}</h2>
              {relatedSubtitle && (
                <span className="text-[#777777] text-[11px] font-tajawal">{relatedSubtitle}</span>
              )}
            </div>
            <div className="grid gap-3.5 md:grid-cols-2">
              {others.slice(0, 4).map((other) => (
                <Link
                  key={other.slug}
                  href={`/guides/${other.slug}`}
                  className="relative block overflow-hidden bg-[#111111] group"
                >
                  <picture>
                    {other.imageDesktop && (
                      <source media="(min-width: 768px)" srcSet={other.imageDesktop} />
                    )}
                    <img
                      src={other.imageMobile || other.imageDesktop || other.image}
                      alt={other.title}
                      loading="lazy"
                      style={{ objectPosition: guideImageObjectPosition(other) }}
                      className="w-full h-[210px] object-cover opacity-90 transition-opacity duration-300 group-hover:opacity-100"
                    />
                  </picture>
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white px-4 pb-4 pt-12">
                    <h3 className="text-[17px] font-bold font-cairo leading-snug">{other.title}</h3>
                    <span className="inline-block mt-3 bg-white text-[#1A1A1A] text-xs font-bold px-[18px] py-2">
                      قراءة الدليل
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </article>
    </main>
  );
}
