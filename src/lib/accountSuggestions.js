// ============================================
// 🎁 «قد يعجبك أيضًا» في تبويب الطلبات
// ============================================
//
// اقتراحان من أوائل منتجات المتجر، بعد استبعاد اللي العميل اشتراه بالفعل.
// قراءة واحدة محدودة، وبلا كتابة. أي فشل في القراءة ⇒ قائمة فاضية
// (القسم يختفي، ولا تظهر منتجات مخترعة).

import { getDb } from "@/lib/firebase";
import { fetchCategoryFirstPage } from "@/lib/listingCache";
import { formatMoney } from "@/app/account/accountFormat";

const SUGGESTION_COUNT = 2;
const SCAN_LIMIT = 12;

function productHref(product) {
  const handle = String(product?.handle || "").trim();
  const id = String(product?.id || "").trim();
  if (handle) return `/products/${encodeURIComponent(handle)}`;
  return id ? `/products/${encodeURIComponent(id)}` : "";
}

function imageOf(product) {
  const first = Array.isArray(product?.images) ? product.images[0] : "";
  return String(first || product?.mainImage || "");
}

export async function accountSuggestions(orders = [], { count = SUGGESTION_COUNT } = {}) {
  const owned = new Set();
  for (const order of Array.isArray(orders) ? orders : []) {
    for (const item of Array.isArray(order?.items) ? order.items : []) {
      const id = String(item?.productId || "").trim();
      if (id) owned.add(id);
    }
  }
  try {
    const data = await fetchCategoryFirstPage(getDb(), "shop-all", SCAN_LIMIT);
    const products = Array.isArray(data?.products) ? data.products : [];
    const out = [];
    for (const product of products) {
      const id = String(product?.id || "").trim();
      const href = productHref(product);
      const title = String(product?.title || "").trim();
      if (!id || !href || !title || owned.has(id)) continue;
      out.push({
        id,
        title,
        href,
        image: imageOf(product),
        priceLabel: formatMoney(Number(product?.price) || 0, "EGP"),
      });
      if (out.length >= count) break;
    }
    return out;
  } catch (_) {
    return [];
  }
}
