// ============================================
// 🖼️ ADMIN PRODUCT IMAGES API — تبديل صور المنتجات من غير حذف
// ============================================
//
// POST /api/admin/product-images
// { products: [{ id, images: [روابط جديدة], expectedImages: [الحالية],
//                colorSwatches?: { اللون: رابط من images } }] }
//
// بديل آمن عن تعديل الصور من واجهة الأدمن، اللي بتحذف ملفات R2
// القديمة بعد الحفظ. هنا الكتابة بتقتصر على images وcolorSwatches
// في مستند المنتج، بشرطين: expectedImages تطابق الصور الحالية،
// ونسخة المستند (updateTime) ما اتغيرتش بين القراءة والكتابة.
// الملفات القديمة بتفضل مكانها، فالرجوع استدعاء تاني بالروابط
// القديمة. الصلاحية: products.edit.

import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { getGoogleAccessToken } from "@/lib/googleServiceAccount";
import { firestoreAdminGet } from "@/lib/firestoreAdmin";
import { kvDeleteManyReport } from "@/lib/kv-cache";
import { SITEMAP_KV_KEY } from "@/lib/sitemapCache";
import { HOMEPAGE_CACHE_KEYS } from "@/lib/homepageSections";
import { listingKeysForCollections } from "@/lib/listingCache";
import { validateProductImagesPayload, productImagesFirestorePatch } from "@/lib/productImages";

// أقسام المنتج من حقول Firestore الخام، لتنظيف كاش صفحات الأقسام والكولكشنز.
function productCollections(fields = {}) {
  const values = [];
  for (const name of ["collections", "categories"]) {
    for (const value of fields[name]?.arrayValue?.values || []) {
      if (typeof value.stringValue === "string") values.push(value.stringValue);
    }
  }
  if (typeof fields.category?.stringValue === "string") values.push(fields.category.stringValue);
  return values;
}

export const dynamic = "force-dynamic";

const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";

// حذف كاش KV على دفعات محدودة: دفعة 80 منتج بتوصل ~1100 مفتاح، وPromise.allSettled
// عليهم مرة واحدة بيصطدم بحدود KV. كل دفعة لوحدها، وفشل دفعة ما بيوقفش اللي بعدها.
const CACHE_DELETE_BATCH_SIZE = 150;

async function clearCacheKeys(keys) {
  const list = [...keys];
  const failed = [];
  for (let start = 0; start < list.length; start += CACHE_DELETE_BATCH_SIZE) {
    const batch = list.slice(start, start + CACHE_DELETE_BATCH_SIZE);
    try {
      const result = await kvDeleteManyReport(batch);
      if (!result?.ok) failed.push(...(Array.isArray(result?.failed) ? result.failed : batch));
    } catch (err) {
      console.error("Product-images cache deletion batch failed:", err);
      failed.push(...batch);
    }
  }
  if (failed.length > 0) {
    console.error(`Product-images cache deletion incomplete: ${failed.length} of ${list.length} keys`);
  }
  return failed.length === 0;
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
    throw new Error(`Firestore product-images commit failed (${res.status})`);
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

  const { products, error } = validateProductImagesPayload(body);
  if (error) return NextResponse.json({ success: false, error }, { status: 400 });

  const auth = await verifyAdminPermission(request, PERMISSIONS.PRODUCTS_EDIT);
  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401 },
    );
  }

  try {
    // التحقق من كل المنتجات قبل أي كتابة، والدفعة كلها commit واحد.
    const writes = [];
    const cacheKeys = new Set([
      SITEMAP_KV_KEY,
      ...HOMEPAGE_CACHE_KEYS,
      "fb_catalog_xml_v10",
      "google_catalog_xml_v3",
    ]);
    const paths = new Set(["/", "/sitemap.xml"]);
    for (const product of products) {
      const doc = await firestoreAdminGet("products", product.id);
      if (!doc) {
        return NextResponse.json(
          { success: false, error: `product_not_found:${product.id}` },
          { status: 404 },
        );
      }
      if (!doc.name || !doc.updateTime) throw new Error("Missing Firestore document version");
      const patch = productImagesFirestorePatch(product, doc.fields || {});
      if (patch.error) {
        return NextResponse.json({ success: false, error: patch.error }, { status: 409 });
      }
      writes.push({
        update: { name: doc.name, fields: patch.fields },
        updateMask: { fieldPaths: patch.fieldPaths },
        currentDocument: { updateTime: doc.updateTime },
      });
      cacheKeys.add(`product_${product.id}`);
      // صفحة المنتج على seo.handle لو اتغيّر، مش على id المستند.
      const handle = doc.fields?.seo?.mapValue?.fields?.handle?.stringValue || product.id;
      cacheKeys.add(`product_stats_${handle}`);
      paths.add(`/products/${handle}`);
      const collections = productCollections(doc.fields);
      for (const key of listingKeysForCollections(collections)) cacheKeys.add(key);
      for (const slug of new Set(collections.map((c) => c.trim().replace(/^\/+/, "")).filter(Boolean))) {
        cacheKeys.add(`collection_${slug}`);
        paths.add(`/collections/${slug}`);
      }
    }

    if (!(await commitWrites(writes))) {
      return NextResponse.json({ success: false, error: "product_changed" }, { status: 409 });
    }

    let cacheCleared = false;
    try {
      cacheCleared = await clearCacheKeys(cacheKeys);
    } catch (err) {
      console.error("Product-images cache deletion failed:", err);
    }
    for (const path of paths) {
      try {
        revalidatePath(path);
      } catch (err) {
        console.error("Product-images path revalidation failed:", err);
        cacheCleared = false;
      }
    }
    return NextResponse.json({
      success: true,
      written: { products: products.map((product) => product.id) },
      cacheCleared,
    });
  } catch (err) {
    console.error("Product-images write failed:", err);
    return NextResponse.json({ success: false, error: "product_images_write_failed" }, { status: 500 });
  }
}
