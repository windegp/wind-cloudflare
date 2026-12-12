import { getDb } from "../../../lib/firebase"; 
import { getFirebaseEdge, getEdgeDb } from "../../../lib/firebase-edge";
import { collection, query, where, getDocs, limit } from "firebase/firestore/lite";
import { notFound } from "next/navigation";
import CategoryView from "./CategoryView";
import { kvGet, kvSet } from "../../../lib/kv-cache"; // 🔥 KV Cache
import { getCachedCategoryFirstPage } from "@/lib/listingCache";
import { buildBreadcrumbJsonLd } from "../../../lib/seo-helpers";

const VIRTUAL = new Set(["shop-all", "sale", "top-rated-all-time", "top-rated-weekly", "most-liked-all-time", "most-liked-weekly"]);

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

  const title = category?.seoTitle || category?.name || fallbackTitle;
  const description = category?.seoDescription || category?.description || `تسوق أحدث تشكيلة من ${title} في WIND. جودة وتصاميم عصرية.`;

  return {
    title: `${title} | WIND`,
    description: description,
    alternates: { canonical: `https://windeg.com/collections/${slug}` },
    openGraph: {
      title: `${title} | WIND`,
      description: description,
      url: `https://windeg.com/collections/${slug}`,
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
  
  const finalCategoryData = serializeData(categoryData || { 
    name: fallbackTitle, 
    subtitle: "WIND ESSENTIALS", 
    description: "تشكيلة حصرية من WIND تناسب ذوقك." 
  });

  let firstPage = null;
  try {
    const result = await getCachedCategoryFirstPage(firestoreDb, slug, { kvGet, kvSet });
    firstPage = result?.data ?? null;
  } catch (error) {
    console.error("Error preloading category products:", error);
  }

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "name": finalCategoryData.name,
    "description": finalCategoryData.seoDescription || finalCategoryData.description || "",
    "url": `https://windeg.com/collections/${slug}`,
    "image": finalCategoryData.image || ""
  };

  if (firstPage?.products.length) {
    jsonLd.mainEntity = {
      "@type": "ItemList",
      itemListElement: firstPage.products.map(({ handle, id }, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: `https://windeg.com/products/${handle || id}`,
      })),
    };
  }

  // 🔥 SEO: BreadcrumbList منفصل تماماً عن CollectionPage schema أعلاه — بدون أي تعديل عليه
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "WIND Shopping", url: "https://windeg.com" },
    { name: finalCategoryData.name, url: `https://windeg.com/collections/${slug}` },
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