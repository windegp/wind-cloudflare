import Link from "next/link";
import { notFound } from "next/navigation";
import { getGuide, getPublishedGuides } from "@/lib/guidesServer";
import GuideBody from "@/components/guides/GuideBody";

export const revalidate = 3600;

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const guide = await getGuide(slug);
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
    },
  };
}

export default async function GuidePage({ params }) {
  const { slug } = await params;
  const guide = await getGuide(slug);
  if (!guide || !guide.published) notFound();

  const others = (await getPublishedGuides()).filter((g) => g.slug !== guide.slug);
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
      { "@type": "ListItem", position: 2, name: "أدلة الشراء", item: "https://windeg.com/guides" },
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
      <article className="max-w-3xl mx-auto px-4 md:px-8 py-12 md:py-16">
        <nav className="text-sm text-[#888] font-tajawal mb-6" aria-label="مسار التنقل">
          <Link href="/" className="hover:text-[#1A1A1A]">الرئيسية</Link>
          <span className="mx-2">/</span>
          <Link href="/guides" className="hover:text-[#1A1A1A]">أدلة الشراء</Link>
          <span className="mx-2">/</span>
          <span className="text-[#1A1A1A]">{guide.title}</span>
        </nav>
        <h1 className="text-[#1A1A1A] text-3xl md:text-4xl font-bold font-cairo leading-snug mb-8">
          {guide.title}
        </h1>
        <GuideBody body={guide.body} />

        {others.length > 0 && (
          <section className="mt-16 pt-10 border-t border-[#EAEAEA]" aria-label="أدلة أخرى">
            <h2 className="text-[#1A1A1A] text-xl font-bold font-cairo mb-5">أدلة أخرى</h2>
            <div className="grid gap-4 md:grid-cols-2">
              {others.map((other) => (
                <Link
                  key={other.slug}
                  href={`/guides/${other.slug}`}
                  className="block border border-[#EAEAEA] rounded-2xl p-5 hover:border-[#1A1A1A]/40 hover:shadow-md transition-all duration-300"
                >
                  <h3 className="text-[#1A1A1A] font-bold font-cairo">{other.title}</h3>
                  <span className="inline-block mt-2 text-sm font-bold text-[#1A1A1A] underline underline-offset-4 decoration-[#1A1A1A]/30">
                    قراءة الدليل
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </article>
    </main>
  );
}
