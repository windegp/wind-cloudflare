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

// عناوين معتمدة لستة أقسام اسمها المخزّن في الإدارة لسه إنجليزي (موافقة إسلام 2026-12-20):
// فساتين / هوديز / جاكيتات / أطقم / شالات / كل المنتجات.
// بتُستخدم كبديل فقط لما تكون خانة seoTitle فاضية — أي قيمة في الإدارة بتغلب عليها.
export const COLLECTION_TITLE_FALLBACKS = {
  dress: "فساتين نسائية",
  hoodie: "هوديز نسائية",
  jacket: "جاكيتات نسائية",
  sets: "أطقم نسائية",
  shawl: "شالات نسائية",
  general: "كل المنتجات",
};

// الاسم المعروض للقسم (H1 والـbreadcrumb والـJSON-LD): seoTitle من الإدارة،
// وإلا العنوان العربي المعتمد، وإلا الاسم المخزّن في Firestore.
export function collectionDisplayName({ slug, seoTitle, name } = {}) {
  const key = String(slug || "").trim().toLowerCase();
  return String(seoTitle || "").trim() || COLLECTION_TITLE_FALLBACKS[key] || String(name || "").trim();
}

// عنوان صفحة قسم: نفس الاسم المعروض، مع اسم البراند مرة واحدة في الآخر.
export function collectionSeoTitle({ slug, seoTitle, name } = {}) {
  return buildSeoTitle(collectionDisplayName({ slug, seoTitle, name }), "");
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
  const rawUpserts = Array.isArray(body.collectionUpserts) ? body.collectionUpserts : [];
  const total = rawProducts.length + rawCollections.length + rawUpserts.length;
  if (total === 0) return { error: "empty_payload" };
  if (total > 100) return { error: "too_many_items" };

  const products = rawProducts.map((item) =>
    cleanItem(item, { idKey: "id", descriptionMax: SEO_PRODUCT_DESCRIPTION_MAX }),
  );
  if (products.some((item) => !item)) return { error: "invalid_item" };
  if (new Set(products.map((item) => item.id)).size !== products.length) {
    return { error: "duplicate_target" };
  }
  const { collections, collectionUpserts, error } = validateCollectionWritePayload(body);
  if (error) return { error };
  return { products, collections, collectionUpserts };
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

// ── توسيع 2026-12-14: كتابة محتوى الأقسام وإنشاء قسم وتعيين منتجات ──
// قواعد Firestore الحية بتسمح بالكتابة من المتصفح للمالك بس، فالموظف
// (أدمن/منتجات) حفظه من الواجهة مش بيتبت. المسار ده بيكتب من السيرفر
// بصلاحيات collections.edit / products.edit، فبيغطي اللي الواجهة مش قادرة
// عليه لغير المالك: bottomDescription، إنشاء قسم جديد (زي sale)،
// وإضافة منتجات لقسم من غير مسح تصنيفاتها التانية.

export const COLLECTION_BOTTOM_DESCRIPTION_MAX = 10000;
export const COLLECTION_SHORT_DESCRIPTION_MAX = 1000;
export const COLLECTION_NAME_MAX = 120;
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

function cleanOptionalText(value, max) {
  if (value === undefined) return undefined;
  const text = String(value ?? "").trim();
  return text.length > max ? null : text;
}

// عنصر قسم موسّع: نفس حقول SEO + محتوى اختياري. أي حقل اختياري
// حاضر بقيمة غير صالحة يرفض الحمولة كلها.
function cleanCollectionItem(item) {
  const base = cleanItem(item, { idKey: "slug", descriptionMax: SEO_COLLECTION_DESCRIPTION_MAX });
  if (!base) return null;
  const bottomDescription = cleanOptionalText(item.bottomDescription, COLLECTION_BOTTOM_DESCRIPTION_MAX);
  const shortDescription = cleanOptionalText(item.shortDescription, COLLECTION_SHORT_DESCRIPTION_MAX);
  if (bottomDescription === null || shortDescription === null) return null;
  return {
    ...base,
    ...(bottomDescription !== undefined ? { bottomDescription } : {}),
    ...(shortDescription !== undefined ? { shortDescription } : {}),
  };
}

// إنشاء/تحديث قسم: slug ثابت لا يتغير، والحقول الغائبة لا تُمس.
// name مطلوب فقط عند الإنشاء (يتحقق منه المسار بعد معرفة وجود المستند).
function cleanCollectionUpsert(item) {
  if (!item || typeof item !== "object") return null;
  const slug = String(item.slug || "").trim().toLowerCase();
  if (!SAFE_SLUG.test(slug)) return null;
  const name = cleanOptionalText(item.name, COLLECTION_NAME_MAX);
  const title = cleanOptionalText(item.title, SEO_TITLE_MAX);
  const description = cleanOptionalText(item.description, SEO_COLLECTION_DESCRIPTION_MAX);
  const shortDescription = cleanOptionalText(item.shortDescription, COLLECTION_SHORT_DESCRIPTION_MAX);
  const bottomDescription = cleanOptionalText(item.bottomDescription, COLLECTION_BOTTOM_DESCRIPTION_MAX);
  if ([name, title, description, shortDescription, bottomDescription].includes(null)) return null;
  const rawIds = item.productIds === undefined ? [] : item.productIds;
  if (!Array.isArray(rawIds) || rawIds.length > 100) return null;
  const productIds = rawIds.map((id) => String(id || "").trim());
  if (productIds.some((id) => !SAFE_ID.test(id))) return null;
  if (new Set(productIds).size !== productIds.length) return null;
  const fields = { name, title, description, shortDescription, bottomDescription };
  const provided = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (Object.keys(provided).length === 0 && productIds.length === 0) return null;
  return { slug, ...provided, productIds };
}

export function validateCollectionWritePayload(body) {
  if (!body || typeof body !== "object") return { error: "invalid_body" };
  const rawCollections = Array.isArray(body.collections) ? body.collections : [];
  const rawUpserts = Array.isArray(body.collectionUpserts) ? body.collectionUpserts : [];
  const collections = rawCollections.map(cleanCollectionItem);
  const collectionUpserts = rawUpserts.map(cleanCollectionUpsert);
  if (collections.some((i) => !i) || collectionUpserts.some((i) => !i)) return { error: "invalid_item" };
  const slugs = [...collections.map((i) => i.slug), ...collectionUpserts.map((i) => i.slug)];
  if (new Set(slugs).size !== slugs.length) return { error: "duplicate_target" };
  return { collections, collectionUpserts };
}

// الصلاحيات المطلوبة لحمولة: منتجات/تعيين منتجات = products.edit،
// أقسام/محتوى/إنشاء = collections.edit.
export function requiredSeoPermissions({ products = [], collections = [], collectionUpserts = [] }) {
  const required = [];
  if (products.length > 0 || collectionUpserts.some((u) => u.productIds?.length > 0)) {
    required.push("products.edit");
  }
  if (collections.length > 0 || collectionUpserts.length > 0) required.push("collections.edit");
  return required;
}

// دمج أكتر من slug قسم في categories المنتج من غير حذف أي تصنيف تاني،
// وكل slug مرة واحدة حتى لو جاي من أكتر من قسم في نفس الطلب.
// بيرجع المصفوفة الجديدة، أو null لو المنتج مربوط بكل الأقسام أصلاً (idempotent).
export function mergeProductCategorySlugs(existingValues, slugs = []) {
  const existing = Array.isArray(existingValues) ? existingValues.filter((v) => typeof v === "string") : [];
  const wanted = [];
  for (const slug of slugs) {
    for (const value of [slug, `/${slug}`]) {
      if (!wanted.includes(value)) wanted.push(value);
    }
  }
  const missing = wanted.filter((value) => !existing.includes(value));
  return missing.length === 0 ? null : [...existing, ...missing];
}

export function mergeProductCategories(existingValues, slug) {
  return mergeProductCategorySlugs(existingValues, [slug]);
}

// دمج كتابات الطلب الواحد على نفس المستند في كتابة واحدة.
// Firestore بيرفض الدفعة كلها لو فيها أكتر من كتابة على نفس المستند، وده بيحصل
// لما نفس المنتج يتعلّم في أكتر من قسم في نفس الطلب، أو لما ييجي في قايمة SEO
// ومتعلّم في قسم كمان. الدمج بيجمع مسارات الحقول والقيم في كتابة واحدة؛ ولو نفس
// المسار جاي بقيمتين مختلفتين ده تعارض حقيقي في الطلب نفسه، مش كتابة تتكرر.
export function mergeDocumentWrites(entries = []) {
  const byDocument = new Map();
  for (const entry of entries) {
    const name = entry?.doc?.name;
    if (!name) return { error: "missing_document" };
    const patch = entry.patch || { fieldPaths: [], fields: {} };
    const current = byDocument.get(name);
    if (!current) {
      byDocument.set(name, {
        doc: entry.doc,
        fieldPaths: [...patch.fieldPaths],
        fields: { ...patch.fields },
      });
      continue;
    }
    if (current.doc.updateTime !== entry.doc.updateTime) return { error: "stale_document" };
    for (const fieldPath of patch.fieldPaths) {
      if (!current.fieldPaths.includes(fieldPath)) current.fieldPaths.push(fieldPath);
    }
    for (const [field, value] of Object.entries(patch.fields)) {
      if (field in current.fields && JSON.stringify(current.fields[field]) !== JSON.stringify(value)) {
        return { error: "conflicting_write" };
      }
      current.fields[field] = value;
    }
  }
  return { writes: [...byDocument.values()] };
}

export function collectionContentFirestorePatch(item) {
  const fieldPaths = ["seoTitle", "seoDescription"];
  const fields = {
    seoTitle: { stringValue: item.title },
    seoDescription: { stringValue: item.description },
  };
  if (item.bottomDescription !== undefined) {
    fieldPaths.push("bottomDescription");
    fields.bottomDescription = { stringValue: item.bottomDescription };
  }
  if (item.shortDescription !== undefined) {
    fieldPaths.push("description");
    fields.description = { stringValue: item.shortDescription };
  }
  return { fieldPaths, fields };
}

// حقول إنشاء قسم جديد بنفس شكل مستندات الإدارة الحالية.
export function newCollectionFirestoreFields(upsert, nowIso) {
  return {
    name: { stringValue: upsert.name },
    slug: { stringValue: upsert.slug },
    subtitle: { stringValue: "" },
    description: { stringValue: upsert.shortDescription || "" },
    bottomDescription: { stringValue: upsert.bottomDescription || "" },
    image: { stringValue: "" },
    seoTitle: { stringValue: upsert.title || "" },
    seoDescription: { stringValue: upsert.description || "" },
    productCount: { integerValue: String(upsert.productIds?.length || 0) },
    updatedAt: { timestampValue: nowIso },
  };
}

// تحديث قسم موجود: الحقول المرسلة فقط، slug لا يُكتب أبداً (لا تغيير له).
export function collectionUpsertFirestorePatch(upsert, nowIso) {
  const map = {
    name: "name",
    title: "seoTitle",
    description: "seoDescription",
    shortDescription: "description",
    bottomDescription: "bottomDescription",
  };
  const fieldPaths = [];
  const fields = {};
  for (const [key, field] of Object.entries(map)) {
    if (upsert[key] !== undefined) {
      fieldPaths.push(field);
      fields[field] = { stringValue: upsert[key] };
    }
  }
  fieldPaths.push("updatedAt");
  fields.updatedAt = { timestampValue: nowIso };
  return { fieldPaths, fields };
}
