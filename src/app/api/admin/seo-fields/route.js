// ============================================
// 🔍 ADMIN SEO FIELDS API — كتابة عناوين ووصف SEO في خانات الإدارة
// ============================================
//
// قرار إسلام (2026-12-13): نصوص SEO تعيش في لوحة التحكم لسهولة
// التغيير، مش في الكود. الخانات موجودة أصلاً:
//   المنتج:   products/{id}.seo.title / seo.description
//   الكولكشن: collections/{doc}.seoTitle / seoDescription
// والتعديل اليومي من خانات SEO في صفحات تعديل المنتج والقسم.
//
// المسار ده للكتابة الجماعية مرة واحدة (نقل النصوص المعتمدة
// للخانات) بدل فتح 30 نموذج يدوياً:
//   POST /api/admin/seo-fields
//   { products: [{ id, title, description }],
//     collections: [{ slug, title, description, name? }] }
// الصلاحيات: products.edit للمنتجات وcollections.edit للأقسام
// (الاتنين لو الحمولة مختلطة). الكتابة عبر Service Account،
// وبعدها مسح كاش KV للصفحات المعدلة عشان النص الجديد يظهر فوراً.
// التحديث يقتصر على المستندات الموجودة، والدفعة كلها تُحفظ معاً.

import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { getGoogleAccessToken } from "@/lib/googleServiceAccount";
import { firestoreAdminGet, firestoreAdminListAll } from "@/lib/firestoreAdmin";
import { kvDeleteManyReport } from "@/lib/kv-cache";
import { SITEMAP_KV_KEY } from "@/lib/sitemapCache";
import { HOMEPAGE_CACHE_KEYS } from "@/lib/homepageSections";
import {
  validateSeoFieldsPayload,
  requiredSeoPermissions,
  productSeoFirestorePatch,
  collectionContentFirestorePatch,
  collectionUpsertFirestorePatch,
  newCollectionFirestoreFields,
  mergeProductCategorySlugs,
  mergeDocumentWrites,
} from "@/lib/seoFields";

export const dynamic = "force-dynamic";

const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

function notFound(error) {
  return NextResponse.json({ success: false, error }, { status: 404 });
}

function prepareWrite(doc, { fieldPaths, fields }) {
  if (!doc?.name || !doc.updateTime) throw new Error("Missing Firestore document version");
  return {
    update: { name: doc.name, fields },
    updateMask: { fieldPaths },
    currentDocument: { updateTime: doc.updateTime },
  };
}

async function commitWrites(writes) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");
  const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:commit`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ writes }),
    },
  );
  if (!res.ok) {
    const failure = await res.json().catch(() => null);
    if (["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"].includes(failure?.error?.status)) return false;
    throw new Error(`Firestore SEO commit failed (${res.status})`);
  }
  return true;
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "invalid_json" }, { status: 400 });
  }

  const { products, collections, collectionUpserts, error } = validateSeoFieldsPayload(body);
  if (error) {
    return NextResponse.json({ success: false, error }, { status: 400 });
  }

  for (const permission of requiredSeoPermissions({ products, collections, collectionUpserts })) {
    const auth = await verifyAdminPermission(
      request,
      permission === "products.edit" ? PERMISSIONS.PRODUCTS_EDIT : PERMISSIONS.COLLECTIONS_EDIT,
    );
    if (!auth.ok) return authError(auth);
  }

  try {
    // كل كتابة بتتجمّع هنا قبل الإرسال، بمفتاح مستند واحد: نفس المنتج ممكن
    // ييجي في قايمة SEO وفي أكتر من قسم في نفس الطلب، وFirestore بيرفض الدفعة
    // كلها لو فيها أكتر من كتابة على نفس المستند. الدمج بيتم في mergeDocumentWrites.
    const pendingWrites = [];
    const createdWrites = [];
    const assignedSlugs = new Map(); // productId -> [slug] لكل الأقسام اللي جت في الطلب
    const productDocs = new Map(); // productId -> مستند واحد مقروء مرة واحدة
    const written = { products: [], collections: [], createdCollections: [], assignedProducts: [] };
    const cacheKeys = new Set([SITEMAP_KV_KEY, ...HOMEPAGE_CACHE_KEYS]);
    const paths = [];

    const getProductDoc = async (productId) => {
      if (!productDocs.has(productId)) {
        productDocs.set(productId, await firestoreAdminGet("products", productId));
      }
      return productDocs.get(productId);
    };

    for (const product of products) {
      const doc = await getProductDoc(product.id);
      if (!doc) return notFound(`product_not_found:${product.id}`);
      pendingWrites.push({ doc, patch: productSeoFirestorePatch(product) });
      written.products.push(product.id);
      cacheKeys.add(`product_${product.id}`);
      paths.push(`/products/${product.id}`);
    }

    let bySlug = null;
    if (collections.length > 0 || collectionUpserts.length > 0) {
      const { documents, truncated } = await firestoreAdminListAll("collections");
      if (truncated) throw new Error("Could not verify all collection targets");
      bySlug = new Map();
      for (const doc of documents) {
        const slug = doc.fields?.slug?.stringValue?.replace(/^\//, "");
        if (!slug) continue;
        bySlug.set(slug, bySlug.has(slug) ? null : doc);
      }
      for (const item of collections) {
        if (!bySlug.has(item.slug)) return notFound(`collection_not_found:${item.slug}`);
        const doc = bySlug.get(item.slug);
        if (!doc) return NextResponse.json({ success: false, error: `ambiguous_collection:${item.slug}` }, { status: 409 });
        pendingWrites.push({ doc, patch: collectionContentFirestorePatch(item) });
        written.collections.push(item.slug);
        cacheKeys.add(`collection_${item.slug}`);
        paths.push(`/collections/${item.slug}`);
      }
    }

    // إنشاء/تحديث أقسام + تعيين منتجات: التحقق من كل الأهداف أولاً،
    // ثم كتابة واحدة ذرية مع شرط نسخة المستند.
    for (const upsert of collectionUpserts) {
      const nowIso = new Date().toISOString();
      const existing = bySlug?.get(upsert.slug);
      if (bySlug?.has(upsert.slug) && !existing) {
        return NextResponse.json({ success: false, error: `ambiguous_collection:${upsert.slug}` }, { status: 409 });
      }
      if (existing) {
        pendingWrites.push({ doc: existing, patch: collectionUpsertFirestorePatch(upsert, nowIso) });
        written.collections.push(upsert.slug);
      } else {
        if (!upsert.name) return notFound(`collection_not_found:${upsert.slug}`);
        const projectId = process.env.FIREBASE_PROJECT_ID;
        createdWrites.push({
          update: {
            name: `projects/${projectId}/databases/(default)/documents/collections/${upsert.slug}`,
            fields: newCollectionFirestoreFields(upsert, nowIso),
          },
          currentDocument: { exists: false },
        });
        written.createdCollections.push(upsert.slug);
      }
      cacheKeys.add(`collection_${upsert.slug}`);
      paths.push(`/collections/${upsert.slug}`);

      for (const productId of upsert.productIds) {
        const doc = await getProductDoc(productId);
        if (!doc) return notFound(`product_not_found:${productId}`);
        const slugs = assignedSlugs.get(productId) || [];
        if (!slugs.includes(upsert.slug)) slugs.push(upsert.slug);
        assignedSlugs.set(productId, slugs);
        cacheKeys.add(`product_${productId}`);
        paths.push(`/products/${productId}`);
      }
    }

    // تصنيفات كل منتج بتتكتب مرة واحدة، بكل الأقسام اللي جت في الطلب مع بعض.
    for (const [productId, slugs] of assignedSlugs) {
      const doc = productDocs.get(productId);
      const current = (doc.fields?.categories?.arrayValue?.values || [])
        .map((value) => value.stringValue)
        .filter(Boolean);
      const merged = mergeProductCategorySlugs(current, slugs);
      if (merged) {
        pendingWrites.push({
          doc,
          patch: {
            fieldPaths: ["categories"],
            fields: {
              categories: { arrayValue: { values: merged.map((value) => ({ stringValue: value })) } },
            },
          },
        });
        written.assignedProducts.push(productId);
      }
    }

    const mergedWrites = mergeDocumentWrites(pendingWrites);
    if (mergedWrites.error) {
      return NextResponse.json(
        { success: false, error: mergedWrites.error },
        { status: mergedWrites.error === "stale_document" ? 409 : 400 },
      );
    }
    const writes = [
      ...mergedWrites.writes.map((entry) => prepareWrite(entry.doc, entry)),
      ...createdWrites,
    ];

    if (!(await commitWrites(writes))) {
      return NextResponse.json({ success: false, error: "seo_target_changed" }, { status: 409 });
    }

    let cacheCleared = false;
    try {
      const cache = await kvDeleteManyReport([...cacheKeys]);
      cacheCleared = cache.ok;
    } catch (err) {
      console.error("SEO cache deletion failed:", err);
    }
    for (const path of paths) {
      try {
        revalidatePath(path);
      } catch (err) {
        console.error("SEO path revalidation failed:", err);
        cacheCleared = false;
      }
    }
    return NextResponse.json({ success: true, written, cacheCleared });
  } catch (err) {
    console.error("SEO fields write failed:", err);
    return NextResponse.json(
      { success: false, error: "seo_write_failed" },
      { status: 500 },
    );
  }
}
