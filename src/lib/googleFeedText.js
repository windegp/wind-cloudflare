// ============================================
// Google Merchant feed title/description builders
//
// Google flagged 369 feed rows for description quality. The old feed sent
// the raw product description (or the title as fallback) unchanged on every
// variant row, so rows of one product were identical, often short, and
// sometimes carried promotional/price/shipping claims Google disallows in
// descriptions. These builders compose honest Arabic copy from real product
// data only: the admin SEO copy Islam controls, the product description,
// material/fit/fabric fields, and the variant's own color/size.
// No prices, no offers, no shipping claims inside description text.
// ============================================

const MAX_TITLE_LENGTH = 150; // Google title limit
const MAX_DESCRIPTION_LENGTH = 1000; // well under Google's 5000 cap
// Room kept free for the variant facts (colour/size/available lists) so they
// never get cut by the cap on a long product description.
const VARIANT_FACTS_RESERVE = 160;

function clean(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function arabicMaterial(value) {
  const material = clean(value);
  if (/^cotton$/i.test(material)) return "قطن";
  // Keep the Arabic wording when the catalogue supplies a parenthetical English gloss.
  const arabic = clean(material.replace(/\([^()]*[A-Za-z][^()]*\)/g, (part) =>
    /\p{Script=Arabic}/u.test(part) ? part : " ",
  ));
  return /\p{Script=Arabic}/u.test(arabic) && !/[A-Za-z]/.test(arabic) ? arabic : "";
}

function stripBrandSuffix(title) {
  return clean(title)
    .replace(/\|\s*WIND(\s*مصر)?\s*$/i, "")
    .replace(/[-–]\s*WIND(\s*مصر)?\s*$/i, "")
    .trim();
}

function containsFact(text, fact) {
  const haystack = clean(text).toLowerCase();
  const needle = clean(fact).toLowerCase();
  return needle.length > 1 && haystack.includes(needle);
}

function containsSize(text, size) {
  const tokens = (value) => clean(value).toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || [];
  const baseTokens = tokens(text);
  const sizeTokens = tokens(size);
  return sizeTokens.length > 0 && baseTokens.some((_, index) =>
    sizeTokens.every((token, offset) => baseTokens[index + offset] === token),
  );
}

function factualTitle(value) {
  return stripBrandSuffix(value)
    .split(/(?<=[.!؟?])\s+|\s*[|،؛]\s*|\s+[-–—]\s+/u)
    .map((part) => part.trim().replace(/[.!؟?]+$/u, ""))
    .filter((part) => part && !PROMO_PATTERN.test(part))
    .join(" - ");
}

// Title pattern: WIND + product (type/material/fit from the approved SEO
// title) + material/fit when missing + variant color + variant size.
export function buildFeedTitle({ seoTitle, title, material, fit, color, size } = {}) {
  const base = factualTitle(seoTitle) || factualTitle(title);
  if (!base) return "";

  const parts = [base];
  for (const fact of [arabicMaterial(material), fit]) {
    if (fact && !containsFact(base, fact) && !parts.some((part) => containsFact(part, fact))) {
      parts.push(clean(fact));
    }
  }
  if (color && !containsFact(base, color)) parts.push(clean(color));
  if (size && !containsSize(base, size)) parts.push(clean(size));

  const withBrand = `WIND ${parts.join(" - ")}`;
  return withBrand.length <= MAX_TITLE_LENGTH
    ? withBrand
    : withBrand.slice(0, MAX_TITLE_LENGTH).trim();
}

// Sentences with promotional, price, or shipping claims do not belong in a
// Merchant description; Google flags them and they go stale.
const PROMO_PATTERN =
  /(شحن|خصم|عرض|تخفيض|دفع عند الاستلام|معاينة|استرجاع|استبدال|%|٪|جنيه|EGP|free\s*shipping|sale|discount)/i;

function factualSentences(text) {
  // htmlToPlainText removes the inline spans but keeps their adjacent labels.
  return clean(text)
    .replace(/(?:اقرأ المزيد\s*(?:عرض أقل)?|عرض أقل)(?=$|[^\p{L}\p{M}])/gu, " ")
    .split(/(?<=[.!؟?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 2 && !PROMO_PATTERN.test(sentence));
}

export function buildFeedDescription({
  seoDescription,
  description,
  material,
  fit,
  fabric,
  color,
  size,
  colors = [],
  sizes = [],
} = {}) {
  const sentences = [];
  const seen = new Set();
  const push = (sentence) => {
    const value = clean(sentence);
    if (!value) return;
    const key = value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    sentences.push(value.endsWith(".") ? value : `${value}.`);
  };

  // Approved admin SEO copy first, then the product's own description.
  for (const sentence of factualSentences(seoDescription)) push(sentence);
  for (const sentence of factualSentences(description)) {
    if (!sentences.some((existing) => containsFact(existing, sentence.slice(0, 40)))) {
      push(sentence);
    }
  }

  const joined = sentences.join(" ");
  const fabricFact = arabicMaterial(fabric) || arabicMaterial(material);
  if (fabricFact && !containsFact(joined, fabricFact)) push(`الخامة: ${fabricFact}`);
  if (fit && !containsFact(joined, fit)) push(`القصة: ${fit}`);

  // The variant facts below are what make rows of one product different, so
  // trim the base copy first and only then append them. Without this the 1000
  // character cap eats them on long descriptions and every variant ends up
  // with the same text.
  const hasVariantFacts = Boolean(color || size || colors.length > 0 || sizes.length > 0);
  if (hasVariantFacts) {
    const baseLimit = MAX_DESCRIPTION_LENGTH - VARIANT_FACTS_RESERVE;
    while (sentences.length > 1 && sentences.join(" ").length > baseLimit) sentences.pop();
    const base = sentences.join(" ");
    if (base.length > baseLimit) {
      sentences[sentences.length - 1] = `${base.slice(0, baseLimit).trim()}…`;
    }
  }

  // Variant-specific facts so rows of one product are not identical.
  if (color) push(`اللون: ${color}`);
  if (size) push(`المقاس: ${size}`);
  const otherColors = colors.filter((value) => value && value !== color);
  if (!color && otherColors.length > 0) push(`الألوان المتاحة: ${otherColors.join("، ")}`);
  const otherSizes = sizes.filter((value) => value && value !== size);
  if (!size && otherSizes.length > 0) push(`المقاسات المتاحة: ${otherSizes.join("، ")}`);

  const result = sentences.join(" ");
  return result.length <= MAX_DESCRIPTION_LENGTH
    ? result
    : `${result.slice(0, MAX_DESCRIPTION_LENGTH).trim()}…`;
}

const GENDER_VALUES = {
  female: "female",
  women: "female",
  woman: "female",
  نسائي: "female",
  نسائية: "female",
  حريمي: "female",
  male: "male",
  men: "male",
  man: "male",
  رجالي: "male",
  رجالية: "male",
  unisex: "unisex",
};

// Gender/age_group are required apparel attributes. Use the explicit admin
// fields first; otherwise derive only from unambiguous collection/product
// type signals (womens-*/mens-*). Unknown stays omitted, never guessed.
export function deriveGenderAge({ gender, ageGroup, categories = [], productType } = {}) {
  const signals = [...categories, productType].map((value) =>
    String(value || "").trim().toLowerCase()
  );

  let derivedGender = GENDER_VALUES[clean(gender).toLowerCase()] || "";
  if (!derivedGender) {
    if (signals.some((value) => value.startsWith("womens-") || value.startsWith("women-"))) {
      derivedGender = "female";
    } else if (signals.some((value) => value.startsWith("mens-") || value.startsWith("men-"))) {
      derivedGender = "male";
    }
  }

  let derivedAge = clean(ageGroup).toLowerCase();
  if (!["adult", "kids", "toddler", "infant", "newborn"].includes(derivedAge)) {
    derivedAge = signals.some((value) => /kids|children|أطفال/.test(value)) ? "kids" : "";
    // WIND's catalogue is adult clothing; only claim adult when the gender
    // signal is clear, otherwise leave it out.
    if (!derivedAge && derivedGender) derivedAge = "adult";
  }

  return { gender: derivedGender, ageGroup: derivedAge };
}
