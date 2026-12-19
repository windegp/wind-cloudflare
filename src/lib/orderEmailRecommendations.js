// اختيار منتجات «قد يعجبك أيضاً» في إيميل تأكيد الطلب.
//
// المصادر بالترتيب: قايمة المنتج نفسه → السلوت العام في إعدادات العروض →
// الاختيار التلقائي (نفس القسم ثم عشوائي). المنتجات غير المتاحة أو المؤرشفة
// بتتخطى، والاختيار بيتكمّل من المصدر اللي بعده، وبحد أقصى 6 منتجات.

export const MAX_EMAIL_RECOMMENDATIONS = 6;

/** تطبيع قايمة handles (نص مفصول بفواصل أو مصفوفة): تنظيف وإزالة التكرار مع
 *  الحفاظ على الترتيب. الحد الافتراضي 6، وبنسيب limit=Infinity لما نجمع
 *  اختيارات أكتر من منتج قبل ما نفلتر غير المتاح/المكرر/المطلوب. */
export function normalizeRecommendationHandles(value, { limit = MAX_EMAIL_RECOMMENDATIONS } = {}) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const handle = String(raw ?? "").trim().toLowerCase();
    if (!handle || seen.has(handle)) continue;
    seen.add(handle);
    out.push(handle);
    if (out.length >= limit) break;
  }
  return out;
}

/** كل المفاتيح اللي ممكن نطابق بيها منتج (handle/slug/seo.handle/id). */
export function productKeys(product = {}) {
  return [product.handle, product.slug, product.seo?.handle, product.id]
    .filter(Boolean)
    .map((key) => String(key).trim().toLowerCase());
}

/**
 * ترتيب الاختيار:
 *   sources = [اختيارات المنتج، السلوت العام، التلقائي]
 * - بنمشي على المصادر بالترتيب، وكل منتج بيتاخد مرة واحدة.
 * - منتجات الطلب نفسه بتتستبعد دايمًا.
 * - غير المتاح (out of stock / مؤرشف) بيتخطى، والاختيار بيتكمّل من المصدر اللي بعده.
 * - topUp=true (الافتراضي): بنكمّل لحد 6 من المصادر اللي بعدها.
 * - topUp=false: بنقف عند أول مصدر رشّح منتجات فعلية.
 */
export function resolveEmailRecommendations({
  sources = [],
  orderedKeys = [],
  isAvailable = () => true,
  limit = MAX_EMAIL_RECOMMENDATIONS,
  topUp = true,
} = {}) {
  const ordered = new Set(orderedKeys.map((key) => String(key).trim().toLowerCase()));
  const taken = new Set();
  const picked = [];
  for (const source of sources) {
    let contributed = 0;
    for (const product of source || []) {
      if (!product) continue;
      if (picked.length >= limit) break;
      const keys = productKeys(product);
      if (!keys.length) continue;
      if (keys.some((key) => ordered.has(key))) continue;
      if (keys.some((key) => taken.has(key))) continue;
      if (!isAvailable(product)) continue;
      keys.forEach((key) => taken.add(key));
      picked.push(product);
      contributed += 1;
    }
    if (!topUp && contributed > 0) break;
  }
  return picked.slice(0, limit);
}

/** بيحوّل قايمة handles لمستندات منتجات من كتالوج متاح (بترتيب القايمة). */
export function productsForHandles(handles, catalog = []) {
  const byKey = new Map();
  for (const product of catalog) {
    for (const key of productKeys(product)) if (!byKey.has(key)) byKey.set(key, product);
  }
  const out = [];
  for (const handle of handles) {
    const product = byKey.get(String(handle).toLowerCase());
    if (product) out.push(product);
  }
  return out;
}

/** قايمة handles المخزّنة على منتج (مصدر إيميله). */
export function productEmailRecommendationHandles(product = {}) {
  return normalizeRecommendationHandles(
    product.emailRecommendationHandles ?? product.metafields?.emailRecommendationHandles ?? [],
  );
}
