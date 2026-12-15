// src/lib/variantOptions.js
//
// مصدر واحد لمعرفة أنهي خانة في الـ variant هي اللون وأنهي هي المقاس.
// قبل كده نفس المنطق كان متكرر في google-catalog و fb-catalog و tiktok-catalog،
// وصفحة المنتج (ProductView) عندها نسخة رابعة بشكل مختلف.
//
// شكل البيانات الحقيقي (متحقق منه من admin/products/create ومن الـ feeds):
// - product.options: مصفوفة [{ name, values: "أحمر, أزرق" }] أو كائن { colors: [], sizes: [] }
// - product.variants: [{ option1Name, option1Value, option2Name, option2Value, ... }]
// - product.material: نص الخامة (خانة حقيقية في لوحة التحكم)
// - في الـ feeds الـ variants بتوصل بصيغة Firestore REST: { option1Name: { stringValue } }

export function isColorOptionName(name = "") {
  const n = String(name).toLowerCase().trim();
  return n.includes("color") || n.includes("colour") || n.includes("لون") || n.includes("الوان");
}

export function isSizeOptionName(name = "") {
  const n = String(name).toLowerCase().trim();
  return n.includes("size") || n.includes("مقاس") || n.includes("حجم");
}

/** قيمة نصية من حقل عادي أو من حقل Firestore REST ({ stringValue }). */
export function plainString(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.stringValue === "string") {
    return value.stringValue;
  }
  return "";
}

/**
 * ترتيب خيار اللون/المقاس داخل options المنتج (1 أو 2)، للـ fallback
 * لما الـ variant نفسه ما يحملش option1Name/option2Name.
 * يقبل options عادية [{name}] أو بصيغة REST [{name:{stringValue}}].
 */
export function optionIndexesFromProductOptions(productOptions) {
  let colorOptionIndex = -1;
  let sizeOptionIndex = -1;
  if (Array.isArray(productOptions)) {
    productOptions.forEach((option, index) => {
      const name = plainString(option?.name);
      if (isColorOptionName(name)) colorOptionIndex = index === 0 ? 1 : 2;
      else if (isSizeOptionName(name)) sizeOptionIndex = index === 0 ? 1 : 2;
    });
  }
  return { colorOptionIndex, sizeOptionIndex };
}

/**
 * قيمة اللون أو المقاس من variant واحد.
 * الأولوية: اسم الخيار داخل الـ variant نفسه، ثم ترتيب options المنتج،
 * ثم حقل color/size المباشر لو موجود (بيانات قديمة).
 */
export function resolveVariantOption(variant, kind, optionIndex = -1) {
  if (!variant || typeof variant !== "object") return "";
  const matches = kind === "color" ? isColorOptionName : isSizeOptionName;
  const name1 = plainString(variant.option1Name);
  const name2 = plainString(variant.option2Name);
  if (matches(name1)) return plainString(variant.option1Value).trim();
  if (matches(name2)) return plainString(variant.option2Value).trim();
  if (optionIndex === 1) return plainString(variant.option1Value).trim();
  if (optionIndex === 2) return plainString(variant.option2Value).trim();
  return plainString(variant[kind]).trim();
}

function splitValues(values) {
  if (Array.isArray(values)) {
    return values
      .map((v) => (typeof v === "string" ? v : plainString(v?.name)).trim())
      .filter(Boolean);
  }
  if (typeof values === "string") {
    return values.split(",").map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function unique(values) {
  return [...new Set(values)];
}

/**
 * كل الألوان والمقاسات الحقيقية لمنتج، من غير تخمين:
 * من options المنتج أولاً، ولو مش موجودة من الـ variants نفسها.
 * بيرجع مصفوفات فاضية لو البيانات مش موجودة فعلاً.
 */
export function extractProductColorsSizes(product) {
  if (!product || typeof product !== "object") return { colors: [], sizes: [] };

  let colors = [];
  let sizes = [];

  if (Array.isArray(product.options)) {
    for (const option of product.options) {
      const name = plainString(option?.name);
      if (isColorOptionName(name)) colors = splitValues(option.values);
      else if (isSizeOptionName(name)) sizes = splitValues(option.values);
    }
  } else if (product.options && typeof product.options === "object") {
    colors = splitValues(product.options.colors);
    sizes = splitValues(product.options.sizes);
  }
  if (!sizes.length && Array.isArray(product.sizes)) sizes = splitValues(product.sizes);

  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length && (!colors.length || !sizes.length)) {
    const { colorOptionIndex, sizeOptionIndex } = optionIndexesFromProductOptions(product.options);
    if (!colors.length) {
      colors = variants.map((v) => resolveVariantOption(v, "color", colorOptionIndex)).filter(Boolean);
    }
    if (!sizes.length) {
      sizes = variants.map((v) => resolveVariantOption(v, "size", sizeOptionIndex)).filter(Boolean);
    }
  }

  return { colors: unique(colors), sizes: unique(sizes) };
}

/** قيمة نصية رقمية من حقل عادي أو من حقل Firestore REST. */
function numericText(value) {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  return plainString(value).trim();
}

/**
 * كل التركيبات الحقيقية الموجودة فعلاً في product.variants: اللون والمقاس
 * وسعر الـ variant نفسه وحالة مخزونه ورقمه.
 *
 * قاعدة الصدق: التركيبات بتتاخد من سجلات الـ variants نفسها فقط، وأي تركيبة
 * مش موجودة في البيانات ما بتتخترعش من ضرب خيارات اللون في خيارات المقاس.
 * التكرار (نفس اللون والمقاس) بيتحذف مع الحفاظ على أول سجل.
 * variant بدون لون أو مقاس حقيقي (زي "Default Title") مش تركيبة، فبيتجاهل.
 */
export function extractProductVariants(product) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (!variants.length) return [];

  const { colorOptionIndex, sizeOptionIndex } = optionIndexesFromProductOptions(product.options);
  const seen = new Set();
  const result = [];

  for (const variant of variants) {
    if (!variant || typeof variant !== "object") continue;
    // لو الـ variant نفسه حامل اسم الخيار (Color/Size/اللون/المقاس)، الاعتماد
    // يكون على الاسم بس. الرجوع لترتيب options بيبقى فقط للـ variant اللي
    // مفيهوش أسماء خيارات أصلاً — وإلا variant اسمه "Title" كان بيتقري لون.
    const hasOptionNames = Boolean(
      plainString(variant.option1Name).trim() || plainString(variant.option2Name).trim()
    );
    const color = resolveVariantOption(variant, "color", hasOptionNames ? -1 : colorOptionIndex);
    const size = resolveVariantOption(variant, "size", hasOptionNames ? -1 : sizeOptionIndex);
    if (!color && !size) continue;

    const key = `${color.toLowerCase()}|${size.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    result.push({
      color,
      size,
      price: numericText(variant.price),
      inventoryStatus: plainString(variant.inventoryStatus).trim(),
      quantity: variant.quantity,
      sku: plainString(variant.sku).trim(),
      variantId: plainString(variant.variantId).trim(),
    });
  }

  return result;
}

/**
 * اللون المطلوب من رابط المنتج (?color=) لو هو فعلاً من ألوان المنتج.
 * المطابقة بتتجاهل حالة الأحرف والمسافات الزائدة، وبتقبل صيغة الـ slug
 * (baby-blue) زي ما بتظهر في معرّفات الكتالوج، لكنها بترجع دائماً الاسم
 * المخزّن نفسه عشان selectedColor يطابق الـ swatch والـ variant بالحرف.
 * أي قيمة مش موجودة في ألوان المنتج بترجع "" فيفضل الاختيار الابتدائي
 * الحالي (أول لون) من غير أي تغيير.
 */
export function resolveRequestedColor(product, requested) {
  const raw = Array.isArray(requested) ? requested[0] : requested;
  if (typeof raw !== "string") return "";

  const normalize = (value) =>
    String(value).trim().toLowerCase().replace(/[\s_-]+/g, "-");
  const wanted = normalize(raw);
  if (!wanted) return "";

  let { colors } = extractProductColorsSizes(product);
  if (!colors.length) colors = splitValues(product?.colors);

  return colors.find((color) => normalize(color) === wanted) || "";
}

/** هل قيمة الـ swatch رابط صورة فعلاً، مش اسم لون أو كود hex؟ */
export function isSwatchImageValue(value) {
  return typeof value === "string" && (value.startsWith("http") || value.includes("/"));
}

/**
 * اللون المطلوب من ?color= مع صورة الـ swatch بتاعته لو القيمة صورة فعلاً.
 * بيرجع { color, image }، والاتنين فاضيين لو اللون مش من ألوان المنتج —
 * يعني نفس سلوك resolveRequestedColor من غير أي تخمين.
 */
export function resolveRequestedColorSelection(product, requested) {
  const color = resolveRequestedColor(product, requested);
  if (!color) return { color: "", image: "" };
  const swatch = product?.colorSwatches?.[color];
  return { color, image: isSwatchImageValue(swatch) ? swatch : "" };
}

/**
 * رقم صورة اللون جوه معرض صور المنتج، أو 0 لو الصورة مش من صور المعرض.
 * عشان الـ thumbnail المعلَّم يطابق الصورة المعروضة بدل ما يقعد على 0.
 */
export function galleryIndexOfImage(images, image) {
  if (!image || !Array.isArray(images)) return 0;
  const index = images.indexOf(image);
  return index >= 0 ? index : 0;
}

/** منتج ظاهر للعملاء؟ غياب status = منتج قديم ظاهر. أي قيمة غير Active = مخفي. */
export function isProductVisible(product) {
  const status = product?.status;
  if (status == null || status === "") return true;
  return String(status).trim().toLowerCase() === "active";
}
