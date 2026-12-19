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

// أبجدية الكود: بدون الأرقام/الحروف المتشابهة — مفيش 0 أو O، ومفيش 1 أو I أو L.
// 31 رمزًا × 4 خانات = 923,521 كود مختلف (32^4 لو استبعدنا 0/O/1/I بس، والـ31
// أسلم للقراءة ومفيش داعي نوسّعها). التوليد بيرفض البايتات اللي بره مضاعفات
// الأبجدية (rejection sampling) عشان التوزيع يبقى متساوي، وبيتعاد لو الكود اشتغل قبل كده.
export const NEXT_ORDER_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const NEXT_ORDER_CODE_LENGTH = 4;

/** كود الطلب القادم: حتمي لكل طلب (نفس المعرّف + نفس المحاولة = نفس الكود)،
 *  بصيغة `WIND-XXXX`. الخصم مش مكتوب في الكود — بيتحدد من الإعدادات وقت التحقق.
 *  المحاولة بتزيد بس لو الكود المولّد موجود بالفعل لطلب تاني. */
export async function nextOrderCodeFor(orderId, attempt = 0) {
  const seed = attempt > 0 ? `next-order:${orderId}:${attempt}` : `next-order:${orderId}`;
  const encode = (value) => new TextEncoder().encode(value);
  let bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encode(seed)));
  const limit = Math.floor(256 / NEXT_ORDER_CODE_ALPHABET.length) * NEXT_ORDER_CODE_ALPHABET.length;
  const chars = [];
  let cursor = 0;
  let round = 0;
  while (chars.length < NEXT_ORDER_CODE_LENGTH) {
    if (cursor >= bytes.length) {
      round += 1;
      bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encode(`${seed}:${round}`)));
      cursor = 0;
    }
    const byte = bytes[cursor++];
    if (byte >= limit) continue;
    chars.push(NEXT_ORDER_CODE_ALPHABET[byte % NEXT_ORDER_CODE_ALPHABET.length]);
  }
  return `WIND-${chars.join("")}`;
}

// أقصى عدد محاولات لو الكود المولّد موجود بالفعل (تعارض).
const MAX_CODE_ATTEMPTS = 8;

// بيدور على كود اتصدر لنفس الطلب قبل كده (sourceOrderId). بيرجع null لو
// مفيش، أو لو الاستعلام نفسه غير متاح/فشل — الكود الجديد بيبقى الخطة البديلة.
async function findCodeForOrder({ store, orderId }) {
  if (typeof store?.query !== "function") return null;
  try {
    const rows = await store.query("promoCodes", {
      filters: [{ field: "sourceOrderId", op: "EQUAL", value: String(orderId) }],
      limit: 1,
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    const code = String(row.id || row.data?.code || "").trim();
    return code || null;
  } catch (e) {
    console.error("[order-email] next-order code lookup failed", e?.code || e?.message);
    return null;
  }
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
  // كود قديم لنفس الطلب (صيغة سابقة أو إرسال مكرر): نستخدمه زي ما هو بدل ما
  // نعمل كود تاني للطلب نفسه. الأكواد القديمة نفسها لسه صالحة في التحقق.
  const existingForOrder = await findCodeForOrder({ store, orderId });
  if (existingForOrder) return { code: existingForOrder, percent };
  // التوليد بيتكرر لو الكود المحسوب اشتغل قبل كده لطلب تاني (أو حصل تعارض
  // وقت الكتابة) — مساحة 4 خانات 923,521 كود، والتعارض بيتحل بإعادة التوليد.
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = await nextOrderCodeFor(orderId, attempt);
    if (await store.getData("promoCodes", code)) continue;
    try {
      await store.commit([{ collection: "promoCodes", id: code, create: true, data: {
        code, type: "percent", value: percent, active: true, usageType: "single_use",
        maxUses: 1, usedCount: 0, usedBy: [], scope: "all", firstOrderOnly: false,
        boundEmail: String(customer.email || "").trim().toLowerCase(),
        boundPhone: String(customer.phone || "").replace(/\D/g, ""),
        source: "next_order_email", sourceOrderId: String(orderId),
        expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), createdAt: new Date().toISOString(),
      } }]);
      return { code, percent };
    } catch (error) {
      console.error("[order-email] next-order code write failed", error?.code || error?.message);
    }
  }
  console.error("[order-email] could not allocate a unique next-order code", { orderId });
  return null;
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
  // بحث بمفاتيح المنتج عشان نلاقي مستند كل سطر بترتيب سطور الطلب نفسه.
  const byKey = new Map();
  for (const product of catalog) {
    for (const key of productKeys(product)) if (!byKey.has(key)) byKey.set(key, product);
  }
  const productForItem = (item) => {
    for (const key of [item?.productId, item?.productHandle, item?.handle, item?.id]) {
      const found = key ? byKey.get(String(key).toLowerCase()) : null;
      if (found) return found;
    }
    return null;
  };

  let settings = null;
  try { settings = await store.getData("settings", "siteSettings"); } catch { settings = null; }
  const globalConfig = settings?.promotions?.orderEmailRecommendations || {};
  const globalHandles = normalizeRecommendationHandles(globalConfig.productIds);
  const topUp = globalConfig.topUp !== false;

  // الاختيارات اليدوية: بترتيب سطور الطلب، ومن غير سقف قبل الفلترة — عشان
  // اختيار صالح ميتشالش لصالح اختيار تلقائي لمجرد إنه جه بعد منتج غير متاح
  // أو منتج موجود في الطلب. الفلترة (غير متاح/مكرر/مطلوب) بتحصل في
  // resolveEmailRecommendations، والسقف بيتطبق بعدها.
  const manualHandles = [];
  for (const item of items || []) {
    const product = productForItem(item);
    if (!product) continue;
    manualHandles.push(...productEmailRecommendationHandles(product));
  }

  const automatic = selectRecommendations(catalog, items, { limit: MAX_EMAIL_RECOMMENDATIONS });
  return resolveEmailRecommendations({
    sources: [
      productsForHandles(normalizeRecommendationHandles(manualHandles, { limit: Infinity }), catalog),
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
