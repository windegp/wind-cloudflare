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
// كولكشن من غير مستند (زي sale الافتراضية) بيتنشئ لها مستند
// بالاسم المرسل عشان تبقى قابلة للتعديل من الإدارة بعد كده.

import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { getGoogleAccessToken } from "@/lib/googleServiceAccount";
import { firestoreAdminList } from "@/lib/firestoreAdmin";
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

async function patchDoc(accessToken, collectionPath, docId, { fieldPaths, fields }) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID env var missing");
  const mask = fieldPaths
    .map((path) => `updateMask.fieldPaths=${encodeURIComponent(path)}`)
    .join("&");
  const url =
    `https://firestore.googleapis.com/v1/projects/${projectId}` +
    `/databases/(default)/documents/${collectionPath}/${encodeURIComponent(docId)}?${mask}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Firestore SEO write failed (${res.status}): ${errBody}`);
  }
  return res.json();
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
    const accessToken = await getGoogleAccessToken(FIRESTORE_SCOPE);
    const written = { products: [], collections: [], createdCollections: [] };
    const cacheKeys = new Set([SITEMAP_KV_KEY, "homepage_data_v1"]);

    for (const product of products) {
      await patchDoc(accessToken, "products", product.id, productSeoFirestorePatch(product));
      written.products.push(product.id);
      cacheKeys.add(`product_${product.id}`);
      revalidatePath(`/products/${product.id}`);
    }

    if (collections.length > 0) {
      // slug -> docId من المستندات الحالية؛ اللي مالوش مستند بيتنشئ.
      const docs = await firestoreAdminList("collections");
      const bySlug = new Map();
      for (const doc of docs) {
        const slug = doc.fields?.slug?.stringValue?.replace(/^\//, "");
        if (slug) bySlug.set(slug, doc.name.split("/").pop());
      }
      for (const collectionItem of collections) {
        let docId = bySlug.get(collectionItem.slug);
        if (!docId) {
          if (!collectionItem.name) {
            return NextResponse.json(
              { success: false, error: `collection_not_found:${collectionItem.slug}`, written },
              { status: 404 },
            );
          }
          docId = collectionItem.slug;
          await patchDoc(accessToken, "collections", docId, {
            fieldPaths: ["name", "slug", "seoTitle", "seoDescription"],
            fields: {
              name: { stringValue: collectionItem.name },
              slug: { stringValue: collectionItem.slug },
              seoTitle: { stringValue: collectionItem.title },
              seoDescription: { stringValue: collectionItem.description },
            },
          });
          written.createdCollections.push(collectionItem.slug);
        } else {
          await patchDoc(
            accessToken,
            "collections",
            docId,
            collectionSeoFirestorePatch(collectionItem),
          );
        }
        written.collections.push(collectionItem.slug);
        cacheKeys.add(`collection_${collectionItem.slug}`);
        revalidatePath(`/collections/${collectionItem.slug}`);
      }
    }

    const cache = await kvDeleteManyReport([...cacheKeys]);
    return NextResponse.json({ success: true, written, cacheCleared: cache.ok });
  } catch (err) {
    console.error("SEO fields write failed:", err);
    return NextResponse.json(
      { success: false, error: "seo_write_failed" },
      { status: 500 },
    );
  }
}
