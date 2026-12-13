// عناوين ووصف SEO يعيشوا في لوحة التحكم، مش في الكود (قرار إسلام 2026-12-13):
//   المنتج:      products/{id}.seo.title / seo.description
//   الكولكشن:    collections/{doc}.seoTitle / seoDescription
// الصفحات تقرأ الخانات دي، ولو فاضية تستخدم قالب بديل آمن.
// الكتابة الجماعية تتم من /api/admin/seo-fields بصلاحية موظف،
// وبعدها التعديل اليومي من خانات SEO في صفحات تعديل المنتج والقسم.

export const SEO_TITLE_MAX = 70; // نفس حد خانة العنوان في الإدارة
export const SEO_PRODUCT_DESCRIPTION_MAX = 320; // نفس حد خانة وصف المنتج
export const SEO_COLLECTION_DESCRIPTION_MAX = 160; // نفس حد خانة وصف القسم

const SAFE_ID = /^[^\s/\\?#]{1,200}$/;

// عنوان نهائي باسم البراند مرة واحدة: لو العنوان المخزن في الإدارة
// فيه WIND أصلاً (زي النصوص المعتمدة المنتهية بـ | WIND) ما نضيفهاش تاني.
export function buildSeoTitle(storedTitle, fallbackName) {
  const title = String(storedTitle || "").trim() || String(fallbackName || "").trim();
  if (!title) return "WIND";
  return /(?<![\p{L}\p{N}\p{M}_])wind(?![\p{L}\p{N}\p{M}_])/iu.test(title) ? title : `${title} | WIND`;
}

function cleanItem(item, { idKey, descriptionMax }) {
  if (!item || typeof item !== "object") return null;
  const id = String(item[idKey] || "").trim();
  const title = String(item.title || "").trim();
  const description = String(item.description || "").trim();
  if (!SAFE_ID.test(id)) return null;
  if (!title || title.length > SEO_TITLE_MAX) return null;
  if (!description || description.length > descriptionMax) return null;
  const name = String(item.name || "").trim();
  return { [idKey]: id, title, description, ...(name ? { name } : {}) };
}

// تحقق من حمولة الكتابة الجماعية. بيرجع { products, collections } منظفة
// أو { error } لو أي عنصر غير صالح — الكتابة كلها تقف، مفيش كتابة جزئية صامتة.
export function validateSeoFieldsPayload(body) {
  if (!body || typeof body !== "object") return { error: "invalid_body" };
  const rawProducts = Array.isArray(body.products) ? body.products : [];
  const rawCollections = Array.isArray(body.collections) ? body.collections : [];
  if (rawProducts.length + rawCollections.length === 0) return { error: "empty_payload" };
  if (rawProducts.length + rawCollections.length > 100) return { error: "too_many_items" };

  const products = rawProducts.map((item) =>
    cleanItem(item, { idKey: "id", descriptionMax: SEO_PRODUCT_DESCRIPTION_MAX }),
  );
  const collections = rawCollections.map((item) =>
    cleanItem(item, { idKey: "slug", descriptionMax: SEO_COLLECTION_DESCRIPTION_MAX }),
  );
  if (products.some((item) => !item) || collections.some((item) => !item)) {
    return { error: "invalid_item" };
  }
  if (new Set(products.map((item) => item.id)).size !== products.length ||
      new Set(collections.map((item) => item.slug)).size !== collections.length) {
    return { error: "duplicate_target" };
  }
  return { products, collections };
}

// حقول Firestore REST لكتابة seo.title/seo.description فقط،
// من غير ما نمس seo.handle أو أي حقل تاني في مستند المنتج.
export function productSeoFirestorePatch({ title, description }) {
  return {
    fieldPaths: ["seo.title", "seo.description"],
    fields: {
      seo: {
        mapValue: {
          fields: {
            title: { stringValue: title },
            description: { stringValue: description },
          },
        },
      },
    },
  };
}

export function collectionSeoFirestorePatch({ title, description }) {
  return {
    fieldPaths: ["seoTitle", "seoDescription"],
    fields: {
      seoTitle: { stringValue: title },
      seoDescription: { stringValue: description },
    },
  };
}
