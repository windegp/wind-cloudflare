import { getDb } from "../../../lib/firebase"; 
import { getFirebaseEdge, getEdgeDb } from "../../../lib/firebase-edge";
import { collection, query, where, getDocs, limit } from "firebase/firestore/lite";
import { notFound } from "next/navigation";
import CategoryView from "./CategoryView";
import { kvGet, kvSet } from "../../../lib/kv-cache"; // 🔥 KV Cache
import { getCachedCategoryFirstPage } from "@/lib/listingCache";
import { buildBreadcrumbJsonLd, buildCollectionJsonLd } from "../../../lib/seo-helpers";
import { collectionSeoTitle, collectionDisplayName } from "../../../lib/seoFields";
import { encodePathSegment, NOINDEX_VIRTUAL_COLLECTIONS } from "@/lib/storefrontPaths";

const VIRTUAL = new Set(["shop-all", "sale", "top-rated-all-time", "top-rated-weekly", "most-liked-all-time", "most-liked-weekly"]);
// صفحات ترتيب داخلية (الأعلى تقييماً/إعجاباً): نفس المنتجات بترتيب مختلف،
// فهرستها = صفحات مكررة رفيعة. تفضل شغالة للعميلات لكن noindex،
// ومش بتنزل في السايت ماب (NOINDEX_VIRTUAL_COLLECTIONS في storefrontPaths).

// Use edge-compatible Firebase when running on edge runtime
const isEdgeRuntime = typeof window === 'undefined' && process.env.NEXT_RUNTIME === 'edge';
const firestoreDb = isEdgeRuntime ? getEdgeDb() : getDb(); 

// Helper function to serialize Firebase data (convert Timestamps to ISO strings)
function serializeData(obj) {
  if (obj === null || obj === undefined) return obj;
  if (obj instanceof Date) return obj.toISOString();
  if (typeof obj !== 'object') return obj;
  
  if (Array.isArray(obj)) {
    return obj.map(item => serializeData(item));
  }
  
  const serialized = {};
  for (const key in obj) {
    if (obj[key] && typeof obj[key].toDate === 'function') {
      serialized[key] = obj[key].toDate().toISOString();
    } else {
      serialized[key] = serializeData(obj[key]);
    }
  }
  return serialized;
} 

// دالة جلب بيانات القسم من السيرفر للـ SEO
async function getCategoryData(slug) {
  // 1. حاول تجيب من KV Cache
  const cacheKey = `collection_${slug}`;
  const cached = await kvGet(cacheKey);
  if (cached) return cached;

  // 2. اجيب من Firebase (مرة واحدة بس لحد ما يحصل تحديث)
  try {
    let catQuery = query(
      collection(firestoreDb, "collections"),
      where("slug", "==", slug),
      limit(1)
    );
    let catSnapshot = await getDocs(catQuery);

    if (catSnapshot.empty) {
      catQuery = query(
        collection(firestoreDb, "collections"),
        where("slug", "==", `/${slug}`),
        limit(1)
      );
      catSnapshot = await getDocs(catQuery);
    }
    
    if (!catSnapshot.empty) {
      const data = catSnapshot.docs[0].data();
      const category = serializeData({ id: catSnapshot.docs[0].id, ...data });

      // 3. خزّن في KV للأبد
      await kvSet(cacheKey, category);

      return category;
    }
  } catch (error) {
    if (!VIRTUAL.has(slug)) throw error;
    console.error("Error fetching virtual category data:", error);
  }
  return null;
}

// 1. توليد الـ Metadata لمحركات البحث
export async function generateMetadata({ params }) {
  const { slug } = await params;
  const category = await getCategoryData(slug);
  if (!category && !VIRTUAL.has(slug)) {
    return { title: "القسم غير موجود | WIND", robots: { index: false, follow: false } };
  }

  const formatSlugToName = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');
  const fallbackTitle = slug === 'isdal' ? 'الإسدالات' : slug === 'shawls' ? 'الشيلان' : formatSlugToName(slug);

  // عنوان ووصف SEO من خانات الإدارة (seoTitle/seoDescription) — قرار إسلام:
  // النصوص تعيش في لوحة التحكم لسهولة التغيير، مش في الكود.
  const displayName = collectionDisplayName({ slug, seoTitle: category?.seoTitle, name: category?.name || fallbackTitle });
  const description = category?.seoDescription || category?.description || `تسوق أحدث تشكيلة من ${displayName} في WIND. جودة وتصاميم عصرية.`;
  // العنوان المخزن ممكن يكون شامل اسم البراند، فما نضيفش | WIND تاني
  const fullTitle = collectionSeoTitle({ slug, seoTitle: category?.seoTitle, name: category?.name || fallbackTitle });

  return {
    title: fullTitle,
    description: description,
    ...(NOINDEX_VIRTUAL_COLLECTIONS.has(slug) ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: `https://windeg.com/collections/${encodePathSegment(slug)}` },
    openGraph: {
      title: fullTitle,
      description: description,
      url: `https://windeg.com/collections/${encodePathSegment(slug)}`,
      siteName: 'WIND',
      images: [{ url: category?.image || "" }],
      type: 'website',
    },
  };
}

// 2. مكون السيرفر الرئيسي
export default async function CategoryPageServer({ params }) {
  const { slug } = await params;
  
  const categoryData = await getCategoryData(slug);
  if (!categoryData && !VIRTUAL.has(slug)) notFound();
  
  const formatSlugToName = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');
  const fallbackTitle = slug === 'isdal' ? 'الإسدالات' : slug === 'shawls' ? 'الشيلان' : formatSlugToName(slug);
  
  const storedCategoryData = serializeData(categoryData || { 
    name: fallbackTitle, 
    subtitle: "WIND ESSENTIALS", 
    description: "تشكيلة حصرية من WIND تناسب ذوقك." 
  });
  // الاسم المعروض (H1 + breadcrumb + JSON-LD) عربي: seoTitle من الإدارة، وإلا العنوان المعتمد، وإلا المخزّن.
  // Firestore نفسه مش بيتكتب فيه حاجة.
  const finalCategoryData = {
    ...storedCategoryData,
    name: collectionDisplayName({ slug, seoTitle: storedCategoryData?.seoTitle, name: storedCategoryData?.name || fallbackTitle }),
  };

  let firstPage = null;
  try {
    const result = await getCachedCategoryFirstPage(firestoreDb, slug, { kvGet, kvSet });
    firstPage = result?.data ?? null;
  } catch (error) {
    console.error("Error preloading category products:", error);
  }

  const jsonLd = buildCollectionJsonLd(finalCategoryData, slug, firstPage?.products ?? []);

  // 🔥 SEO: BreadcrumbList منفصل تماماً عن CollectionPage schema أعلاه — بدون أي تعديل عليه
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "WIND Shopping", url: "https://windeg.com" },
    { name: finalCategoryData.name, url: `https://windeg.com/collections/${encodeURIComponent(slug)}` },
  ]);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd).replace(/</g, "\\u003c") }}
      />
      <CategoryView
        key={slug}
        initialSlug={slug}
        initialCategoryData={finalCategoryData}
        initialProducts={firstPage?.products ?? null}
        initialLastDocId={firstPage?.lastDocId ?? null}
        initialHasMore={firstPage?.hasMore ?? false}
      />
    </>
  );
}