import { NextResponse } from "next/server";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore/lite";
import { getDb } from "@/lib/firebase";
import { isProductHiddenFromListings } from "@/lib/inventoryHelpers";
import { isProductVisible } from "@/lib/variantOptions";

// بحث المنتجات: قائمة المنتجات الظاهرة بتتجاب مرة وتتخزن في الذاكرة دقيقة،
// والبحث بيتم في السيرفر على العنوان والـhandle. الكتالوج صغير فده أسرع
// وأرخص من أي فهرس خارجي، وبيشتغل من غير أي مكتبة زيادة في المتصفح.
const TTL_MS = 60 * 1000;
let cache = { at: 0, products: [] };

export function normalizeSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

async function loadProducts() {
  if (Date.now() - cache.at < TTL_MS && cache.products.length > 0) return cache.products;
  const db = getDb();
  const snap = await getDocs(query(collection(db, "products"), orderBy("createdAt", "desc"), limit(400)));
  const products = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => isProductVisible(p) && !isProductHiddenFromListings(p.variants))
    .map((p) => ({
      id: p.id,
      handle: p.handle || p.seo?.handle || String(p.id),
      title: p.title || p.name || "",
      price: Number(p.price) || 0,
      image: (Array.isArray(p.images) && p.images[0]) || p.image || "",
      haystack: normalizeSearchText(`${p.title || p.name || ""} ${p.handle || ""} ${p.seo?.title || ""}`),
    }));
  cache = { at: Date.now(), products };
  return products;
}

export async function GET(request) {
  const q = normalizeSearchText(new URL(request.url).searchParams.get("q"));
  if (q.length < 2) return NextResponse.json({ ok: true, results: [] });
  const words = q.split(" ").filter(Boolean);
  let products = [];
  try {
    products = await loadProducts();
  } catch (error) {
    return NextResponse.json({ ok: false, error: "search_unavailable", results: [] }, { status: 500 });
  }
  const results = products
    .filter((p) => words.every((word) => p.haystack.includes(word)))
    .slice(0, 12)
    .map(({ haystack, ...rest }) => rest);
  return NextResponse.json({ ok: true, results });
}
