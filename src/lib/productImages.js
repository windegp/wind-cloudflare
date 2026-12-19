// ============================================
// 🖼️ PRODUCT IMAGES — تبديل آمن لصور المنتج من غير حذف القديم
// ============================================
// الحمولة استبدال واحد-لواحد: كل صورة جديدة مكان صورة حالية بنفس
// الترتيب، ولازم expectedImages تطابق صور المستند الحالية بالظبط.
// كده أي تعديل حصل في الأدمن بعد تجهيز الدفعة يوقف الكتابة بدل ما
// يتكتب فوقه. colorSwatches اللي بتشاور على صورة قديمة بتتنقل
// تلقائياً لبديلتها بنفس الترتيب، والقيم اللي مش روابط (ألوان hex)
// بتفضل زي ما هي. مفيش هنا أي حذف ملفات من R2 — الرجوع مجرد
// استدعاء تاني بالروابط القديمة.

const ALLOWED_HOSTS = new Set(["media.windeg.com", "ik.imagekit.io"]);
const IMAGE_EXTENSIONS = /\.(webp|jpe?g|png|avif|gif)$/i;
const MAX_PRODUCTS = 100;
const MAX_IMAGES = 30;

export function isAllowedProductImageUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    ALLOWED_HOSTS.has(url.hostname) &&
    !url.username &&
    !url.password &&
    IMAGE_EXTENSIONS.test(url.pathname)
  );
}

function validateImageList(value, { allowAnyUrl = false } = {}) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_IMAGES) return false;
  if (new Set(value).size !== value.length) return false;
  return value.every((item) =>
    allowAnyUrl
      ? typeof item === "string" && item.length > 0 && item.length <= 2048
      : isAllowedProductImageUrl(item),
  );
}

export function validateProductImagesPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_payload" };
  const { products } = body;
  if (!Array.isArray(products) || products.length === 0 || products.length > MAX_PRODUCTS) {
    return { error: "invalid_products" };
  }
  const seen = new Set();
  const normalized = [];
  for (const product of products) {
    if (!product || typeof product !== "object" || Array.isArray(product)) {
      return { error: "invalid_product" };
    }
    const { id, images, expectedImages, colorSwatches } = product;
    if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id) || seen.has(id)) {
      return { error: "invalid_product_id" };
    }
    seen.add(id);
    if (!validateImageList(images)) return { error: `invalid_images:${id}` };
    // expectedImages هي الصور الحالية كما هي في المستند — ممكن تكون
    // روابط قديمة بأي شكل، فبنقبل أي نص غير فاضي وبنقارنه حرفياً.
    if (!validateImageList(expectedImages, { allowAnyUrl: true })) {
      return { error: `invalid_expected_images:${id}` };
    }
    if (images.length !== expectedImages.length) return { error: `image_count_mismatch:${id}` };
    let swatches;
    if (colorSwatches !== undefined) {
      if (!colorSwatches || typeof colorSwatches !== "object" || Array.isArray(colorSwatches)) {
        return { error: `invalid_color_swatches:${id}` };
      }
      swatches = {};
      for (const [key, value] of Object.entries(colorSwatches)) {
        if (!key || key.length > 200 || !images.includes(value)) {
          return { error: `invalid_color_swatches:${id}` };
        }
        swatches[key] = value;
      }
    }
    normalized.push({ id, images, expectedImages, colorSwatches: swatches });
  }
  return { products: normalized };
}

const stringArray = (field) =>
  (field?.arrayValue?.values || []).map((value) => value.stringValue).filter((v) => typeof v === "string");

const stringMap = (field) => {
  const out = {};
  for (const [key, value] of Object.entries(field?.mapValue?.fields || {})) {
    if (typeof value.stringValue === "string") out[key] = value.stringValue;
  }
  return out;
};

// يبني كتابة Firestore لمنتج واحد، أو يرجع error لو الصور الحالية
// مش مطابقة للمتوقع. الحقول المكتوبة images وcolorSwatches بس.
export function productImagesFirestorePatch(product, docFields = {}) {
  const currentImages = stringArray(docFields.images);
  const matches =
    currentImages.length === product.expectedImages.length &&
    currentImages.every((url, index) => url === product.expectedImages[index]);
  if (!matches) return { error: `images_changed:${product.id}` };

  const replacement = new Map(product.expectedImages.map((oldUrl, index) => [oldUrl, product.images[index]]));
  const currentSwatches = stringMap(docFields.colorSwatches);
  const nextSwatches = {};
  for (const [key, value] of Object.entries(currentSwatches)) {
    nextSwatches[key] = replacement.get(value) || value;
  }
  for (const [key, value] of Object.entries(product.colorSwatches || {})) {
    if (!(key in currentSwatches)) return { error: `unknown_swatch:${product.id}` };
    nextSwatches[key] = value;
  }

  const fields = {
    images: { arrayValue: { values: product.images.map((url) => ({ stringValue: url })) } },
  };
  const fieldPaths = ["images"];
  if (Object.keys(nextSwatches).length > 0 || docFields.colorSwatches) {
    fields.colorSwatches = {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(nextSwatches).map(([key, value]) => [key, { stringValue: value }]),
        ),
      },
    };
    fieldPaths.push("colorSwatches");
  }
  return { fieldPaths, fields };
}
