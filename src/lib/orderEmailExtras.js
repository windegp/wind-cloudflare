import { serverOrderStore } from "@/lib/serverOrderStore";
import { getVariantBehavior, isProductHiddenFromListings } from "@/lib/inventoryHelpers";
import { isProductVisible } from "@/lib/variantOptions";
import {
  MAX_EMAIL_RECOMMENDATIONS, normalizeRecommendationHandles, productKeys,
  productEmailRecommendationHandles, productsForHandles, resolveEmailRecommendations,
} from "@/lib/orderEmailRecommendations";

// Pure selection: chosen (showInOrderEmail) first; otherwise same-category
// random, then any random. Ordered products and unavailable products never appear.
export function productCategories(p = {}) {
  const out = [];
  for (const v of [p.category, p.type, p.collections]) if (typeof v === "string" && v) out.push(v);
  for (const v of [p.categories, p.collectionIds]) if (Array.isArray(v)) out.push(...v.map(String));
  return [...new Set(out)];
}
// نفس تعريف المتجر بالظبط: منتج ظاهر + عنده variant واحد على الأقل قابل
// للشراء (inventoryHelpers.getVariantBehavior)، والمنتجات القديمة بدون
// variants بترجع لنفس fallback صفحة المنتج (quantity أو sellOutOfStock).
// مفيش تعريف تاني لـ«متوفر» هنا.
export function isAvailable(p = {}) {
  if (!isProductVisible(p)) return false;
  if (isProductHiddenFromListings(p.variants)) return false;
  const variants = Array.isArray(p.variants) ? p.variants : [];
  if (variants.length) {
    return variants.some((v) => getVariantBehavior(v?.inventoryStatus).canPurchase);
  }
  return Number(p.quantity) > 0 || p.sellOutOfStock === "Yes";
}
export const isInStock = isAvailable;
export function selectRecommendations(products, orderedItems, { limit = 6, random = Math.random } = {}) {
  const ordered = new Set();
  const cats = new Set();
  for (const i of orderedItems || []) {
    for (const k of [i.id, i.productId, i.handle, i.productHandle]) if (k) ordered.add(String(k));
    productCategories(i).forEach(c => cats.add(c));
  }
  // Line items from orders stored before category was carried on them have
  // no category fields; recover the ordered categories from the matching
  // products so same-category picks do not degrade to random.
  for (const p of products || []) {
    if ([p.id, p.handle, p.slug, p.seo?.handle].some(k => k && ordered.has(String(k)))) {
      productCategories(p).forEach(c => cats.add(c));
    }
  }
  const pool = (products || []).filter(p => isAvailable(p) &&
    ![p.id, p.handle, p.slug, p.seo?.handle].some(k => k && ordered.has(String(k))));
  const shuffle = arr => arr.map(v => [random(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  const chosen = pool.filter(p => p.showInOrderEmail === true);
  if (chosen.length) return chosen.slice(0, limit);
  const same = shuffle(pool.filter(p => productCategories(p).some(c => cats.has(c))));
  const rest = shuffle(pool.filter(p => !same.includes(p)));
  return [...same, ...rest].slice(0, limit);
}

async function codeForOrder(orderId) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`next-order:${orderId}`)));
  return "WIND" + [...bytes.slice(0, 5)].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Extras for the customer confirmation email. Never throws: on any failure
 * the email simply goes without the discount/recommendation sections.
 * The next-order code is created only when the signed quote says this is the
 * customer's first order, so repeat orders never carry the section. */
export async function ensureNextOrderCode({ orderId, customer = {}, isFirstOrder = false, store = serverOrderStore } = {}) {
  const settings = await store.getData("settings", "siteSettings");
  const cfg = settings?.promotions?.nextOrderEmail || {};
  const percent = Number(cfg.percent);
  if (!isFirstOrder || cfg.enabled !== true || !(percent > 0 && percent <= 100) || !orderId) return null;
  const code = await codeForOrder(orderId);
  if (!(await store.getData("promoCodes", code))) {
    await store.commit([{ collection: "promoCodes", id: code, create: true, data: {
      code, type: "percent", value: percent, active: true, usageType: "single_use",
      maxUses: 1, usedCount: 0, usedBy: [], scope: "all", firstOrderOnly: false,
      boundEmail: String(customer.email || "").trim().toLowerCase(),
      boundPhone: String(customer.phone || "").replace(/\D/g, ""),
      source: "next_order_email", sourceOrderId: String(orderId),
      expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), createdAt: new Date().toISOString(),
    } }]);
  }
  return { code, percent };
}
/**
 * ترتيب المنتجات في الإيميل:
 *   1) قايمة المنتج نفسه (emailRecommendationHandles على المنتج المطلوب)
 *   2) السلوت العام (settings.promotions.orderEmailRecommendations.productIds)
 *   3) التلقائي: نفس القسم ثم عشوائي (selectRecommendations)
 * غير المتاح بيتخطى والاختيار بيتكمّل من المصدر اللي بعده، وبحد أقصى 6،
 * وtopUp=false بيوقف عند أول مصدر رشّح منتجات فعلية.
 */
async function pickRecommendations({ items = [], store }) {
  const rows = await store.query("products", { limit: 200 });
  const catalog = rows.map((row) => ({ id: row.id, ...row.data }));
  const orderedKeys = [];
  for (const item of items || []) {
    for (const key of [item.id, item.productId, item.handle, item.productHandle]) {
      if (key) orderedKeys.push(String(key));
    }
  }
  const orderedSet = new Set(orderedKeys.map((key) => key.toLowerCase()));
  const orderedProducts = catalog.filter((product) =>
    productKeys(product).some((key) => orderedSet.has(key)));

  let settings = null;
  try { settings = await store.getData("settings", "siteSettings"); } catch { settings = null; }
  const globalConfig = settings?.promotions?.orderEmailRecommendations || {};
  const globalHandles = normalizeRecommendationHandles(globalConfig.productIds);
  const topUp = globalConfig.topUp !== false;

  // قوايم المنتجات المطلوبة نفسها (لو الأدمن حطّ لكل منتج قايمته).
  const productPicks = [];
  for (const product of orderedProducts) {
    for (const handle of productEmailRecommendationHandles(product)) productPicks.push(handle);
  }

  const automatic = selectRecommendations(catalog, items, { limit: MAX_EMAIL_RECOMMENDATIONS });
  return resolveEmailRecommendations({
    sources: [
      productsForHandles(normalizeRecommendationHandles(productPicks), catalog),
      productsForHandles(globalHandles, catalog),
      automatic,
    ],
    orderedKeys,
    isAvailable,
    limit: MAX_EMAIL_RECOMMENDATIONS,
    topUp,
  });
}

export async function getOrderEmailExtras({ orderId, customer = {}, items = [], isFirstOrder = false, store = serverOrderStore } = {}) {
  const extras = { nextOrderDiscount: null, recommendations: [], heroImage: '' };
  try {
    extras.nextOrderDiscount = await ensureNextOrderCode({ orderId, customer, isFirstOrder, store });
  } catch (e) { console.error("[order-email] next-order code failed", e?.code || e?.message); }
  try {
    const hero = await store.getData("homepage", "main-hero");
    extras.heroImage = hero?.slides?.[0]?.image || '';
  } catch (e) { console.error("[order-email] hero failed", e?.code || e?.message); }
  try {
    extras.recommendations = await pickRecommendations({ items, store });
  } catch (e) { console.error("[order-email] recommendations failed", e?.code || e?.message); }
  return extras;
}
