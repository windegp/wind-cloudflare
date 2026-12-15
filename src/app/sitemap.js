import { getDb } from "@/lib/firebase";
import { collection, getDocs, query, limit } from "firebase/firestore/lite";
import { kvGet, kvSet } from "@/lib/kv-cache";
import { isProductVisible } from "@/lib/variantOptions";
import { SITEMAP_KV_KEY } from "@/lib/sitemapCache";
import { getPublishedGuides } from "@/lib/guidesServer";

export const revalidate = 86400;

// encodeURIComponent leaves a few reserved punctuation characters unchanged.
function encodePathSegment(segment) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function modifiedAt(value) {
  if (value == null) return undefined;
  const date = new Date(typeof value.seconds === "number" ? value.seconds * 1000 : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export default async function sitemap() {
  const baseUrl = "https://windeg.com";
  let products = [];
  let collections = [];
  try {
    const cached = await kvGet(SITEMAP_KV_KEY);
    if (Array.isArray(cached?.products) && Array.isArray(cached?.collections)) {
      ({ products, collections } = cached);
    } else {
      const db = getDb();
      const [productResult, collectionResult] = await Promise.allSettled([
        getDocs(query(collection(db, "products"), limit(1000))),
        getDocs(query(collection(db, "collections"), limit(200))),
      ]);
      products = (productResult.value?.docs || []).map((doc) => {
        const { handle, updatedAt, status, collections } = doc.data();
        return { id: doc.id, handle, updatedAt, status, collections };
      });
      collections = (collectionResult.value?.docs || []).map((doc) => {
        const { slug, updatedAt } = doc.data();
        return { slug: String(slug || doc.id).replace(/^\//, ""), updatedAt };
      });
      if (productResult.status === "fulfilled" && collectionResult.status === "fulfilled") {
        await kvSet(SITEMAP_KV_KEY, { products, collections });
      } else {
        console.error("Error fetching sitemap data:", productResult.reason || collectionResult.reason);
      }
    }
  } catch (error) {
    console.error("Error fetching sitemap data:", error);
  }

  const collectionDates = new Map([["shop-all", undefined], ["sale", undefined]]);
  for (const { slug, updatedAt } of collections) {
    if (!slug) continue;
    const date = modifiedAt(updatedAt);
    const previous = collectionDates.get(slug);
    if (!previous || (date && date > previous)) collectionDates.set(slug, date);
  }

  let newestProductDate;
  const productEntries = [];
  for (const product of products) {
    if (!isProductVisible(product)) continue;
    const date = modifiedAt(product.updatedAt);
    // lastmod الصفحة الرئيسية من المنتجات الظاهرة فقط، مش من مسودة/محوّل
    if (date && (!newestProductDate || date > newestProductDate)) newestProductDate = date;
    productEntries.push({
      url: `${baseUrl}/products/${encodePathSegment(product.id || product.handle)}`,
      lastModified: date,
      changeFrequency: "daily",
      priority: 0.7,
    });
  }

  // أدلة الشراء: المنشور منها فقط (افتراضي معتمد + تعديلات الأدمن).
  let guideEntries = [];
  try {
    const guides = await getPublishedGuides();
    guideEntries = [
      { url: `${baseUrl}/guides`, changeFrequency: "monthly", priority: 0.6 },
      ...guides.map((guide) => ({
        url: `${baseUrl}/guides/${guide.slug}`,
        lastModified: modifiedAt(guide.updatedAt),
        changeFrequency: "monthly",
        priority: 0.6,
      })),
    ];
  } catch (error) {
    console.error("Error fetching guides for sitemap:", error);
  }

  return [
    { url: baseUrl, lastModified: newestProductDate, changeFrequency: "weekly", priority: 1 },
    ...guideEntries,
    ...Array.from(collectionDates, ([slug, lastModified]) => ({
      url: `${baseUrl}/collections/${encodePathSegment(slug)}`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.8,
    })),
    ...productEntries,
  ];
}
