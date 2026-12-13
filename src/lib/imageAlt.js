// src/lib/imageAlt.js
//
// نصوص بديلة (alt) عربية صادقة لصور المنتجات والأقسام والبانرات.
// الهدف: بحث صور جوجل وقارئات الشاشة يفهموا الصورة من غير حشو كلمات،
// وكل صورة مختلفة لنفس المنتج يبقى ليها وصف مختلف (لون أو رقم صورة).
//
// قواعد:
// - بنبني الوصف من بيانات حقيقية بس: اسم المنتج، اللون المعروف، الخامة لو موجودة.
// - ما بنكررش اللون لو هو أصلاً جوه اسم المنتج.
// - الصور الزخرفية بس هي اللي alt بتاعها فاضي، ودي قرار المكون نفسه.

const MAX_ALT_LENGTH = 125;

function clean(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function cap(text) {
  const value = clean(text);
  if (value.length <= MAX_ALT_LENGTH) return value;
  return `${value.slice(0, MAX_ALT_LENGTH - 1).trim()}…`;
}

function includesText(haystack, needle) {
  return clean(haystack).toLowerCase().includes(clean(needle).toLowerCase());
}

/**
 * وصف صورة منتج.
 * product: { title|name, material }
 * options: { color, index, total }
 * - color: لون الصورة المعروضة فعلاً لو معروف (اختيار العميلة أو صورة لون).
 * - index/total: ترتيب الصورة في المعرض عشان الصور ما تتكررش بنفس الوصف.
 */
export function productImageAlt(product, options = {}) {
  const title = clean(product?.title || product?.name);
  const color = clean(options.color);
  const index = Number.isInteger(options.index) ? options.index : null;
  const total = Number.isInteger(options.total) ? options.total : null;

  if (!title) {
    return color ? cap(`منتج WIND بلون ${color}`) : "منتج WIND";
  }

  const parts = [title];

  const material = clean(product?.material);
  if (material && !includesText(title, material)) {
    parts.push(material);
  }

  if (color && !includesText(title, color)) {
    parts.push(`لون ${color}`);
  } else if (index !== null && total !== null && total > 1 && index > 0) {
    // نفس المنتج بصور مختلفة ومن غير لون معروف: رقم الصورة يفرّق الوصف.
    parts.push(`صورة ${index + 1}`);
  }

  return cap(parts.join(" – "));
}

// A selected color is not necessarily the color of the displayed image.
export function displayedProductImageAlt(product, { image, selectedColor, index, total } = {}) {
  const mapped = selectedColor ? product?.colorSwatches?.[selectedColor] : null;
  const color = typeof mapped === "string" && mapped.includes("/") && mapped === image
    ? selectedColor : undefined;
  return productImageAlt(product, { color, index, total });
}

/** وصف صورة قسم/تشكيلة. */
export function collectionImageAlt(name) {
  const value = clean(name);
  if (!value) return "تشكيلة WIND";
  if (includesText(value, "تشكيلة") || includesText(value, "WIND")) return cap(value);
  return cap(`تشكيلة ${value} من WIND`);
}

/** وصف بانر/قسم في الصفحة الرئيسية، ببديل عربي صادق لو العنوان فاضي. */
export function bannerImageAlt(title, fallback = "تشكيلة WIND") {
  const value = clean(title);
  return cap(value || fallback);
}

/** وصف صورة لون (swatch). */
export function colorSwatchAlt(colorName, product) {
  const color = clean(colorName);
  const title = clean(product?.title || product?.name);
  if (color && title) return cap(`${title} – لون ${color}`);
  if (color) return cap(`لون ${color}`);
  return title ? cap(title) : "لون المنتج";
}
