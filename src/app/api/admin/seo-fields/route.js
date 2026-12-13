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
import {
  validateSeoFieldsPayload,
  productSeoFirestorePatch,
  collectionSeoFirestorePatch,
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

  const { products, collections, error } = validateSeoFieldsPayload(body);
  if (error) {
    return NextResponse.json({ success: false, error }, { status: 400 });
  }

  if (products.length > 0) {
    const auth = await verifyAdminPermission(request, PERMISSIONS.PRODUCTS_EDIT);
    if (!auth.ok) return authError(auth);
  }
  if (collections.length > 0) {
    const auth = await verifyAdminPermission(request, PERMISSIONS.COLLECTIONS_EDIT);
    if (!auth.ok) return authError(auth);
  }

  try {
    const writes = [];
    const written = { products: [], collections: [] };
    const cacheKeys = new Set([SITEMAP_KV_KEY, "homepage_data_v1"]);
    const paths = [];

    for (const product of products) {
      const doc = await firestoreAdminGet("products", product.id);
      if (!doc) return notFound(`product_not_found:${product.id}`);
      writes.push(prepareWrite(doc, productSeoFirestorePatch(product)));
      written.products.push(product.id);
      cacheKeys.add(`product_${product.id}`);
      paths.push(`/products/${product.id}`);
    }

    if (collections.length > 0) {
      const { documents, truncated } = await firestoreAdminListAll("collections");
      if (truncated) throw new Error("Could not verify all collection targets");
      const bySlug = new Map();
      for (const doc of documents) {
        const slug = doc.fields?.slug?.stringValue?.replace(/^\//, "");
        if (!slug) continue;
        bySlug.set(slug, bySlug.has(slug) ? null : doc);
      }
      for (const item of collections) {
        if (!bySlug.has(item.slug)) return notFound(`collection_not_found:${item.slug}`);
        const doc = bySlug.get(item.slug);
        if (!doc) return NextResponse.json({ success: false, error: `ambiguous_collection:${item.slug}` }, { status: 409 });
        writes.push(prepareWrite(doc, collectionSeoFirestorePatch(item)));
        written.collections.push(item.slug);
        cacheKeys.add(`collection_${item.slug}`);
        paths.push(`/collections/${item.slug}`);
      }
    }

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
