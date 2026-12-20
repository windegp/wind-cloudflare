// app/products/[id]/page.js
import { getDb } from "@/lib/firebase"; 
import { getFirebaseEdge, getEdgeDb } from "@/lib/firebase-edge";
import { doc, getDoc } from "firebase/firestore/lite";
import ProductView from "./ProductView"; 
import ProductPageSkeleton from "./ProductPageSkeleton.jsx";
import { Suspense, cache } from 'react';
import { redirect, notFound } from 'next/navigation';
import { kvGet, kvSet } from "@/lib/kv-cache"; // 🔥 KV Cache
import { getVariantBehavior } from "@/lib/inventoryHelpers";
import { buildMerchantReturnPolicyJsonLd, buildProductBreadcrumbJsonLd, buildProductJsonLd, buildShippingDetailsJsonLd, getProductBreadcrumbCategory } from "@/lib/seo-helpers";
import { getProductStatsServer } from "@/lib/getProductStatsServer";
import { isProductVisible, resolveRequestedColorSelection } from "@/lib/variantOptions";
import { getSiteSettingsServer } from "@/lib/getSiteSettingsServer";
import { buildSeoTitle } from "@/lib/seoFields";

// Use edge-compatible Firebase when running on edge runtime
const isEdgeRuntime = typeof window === 'undefined' && process.env.NEXT_RUNTIME === 'edge';
const firestoreDb = isEdgeRuntime ? getEdgeDb() : getDb(); 

// تم تغليف الدالة بـ cache لضمان جلب المنتج مرة واحدة فقط لكل طلب سيرفر (توفير كوتا)
// 🔥 الآن ترجع أيضاً علامة "ترحيل" (redirectTo) لو المستند تم نقله لرابط جديد،
// بدل بيانات المنتج العادية — يستخدمها كل من generateMetadata و Page لعمل تحويل 301 فوري.
const getProductData = cache(async (id) => {
  if (!id) return null;

  // 1. حاول تجيب من KV Cache
  const cacheKey = `product_${id}`;
  const cached = await kvGet(cacheKey);
  if (cached) {
    // 🔥 لو النسخة المخزّنة في الكاش (من قبل الترحيل) تحمل علامة ترحيل قديمة، نحترمها فوراً
    if (cached.status === "Redirected" && cached.redirectedTo) {
      return { __redirectTo: cached.redirectedTo };
    }
    return cached;
  }

  // 2. اجيب من Firebase (مرة واحدة بس لحد ما يحصل تحديث)
  try {
    const docRef = doc(firestoreDb, "products", id);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();

      // 🔥 المستند تم ترحيله لرابط جديد — لا نخزّنه في KV كمنتج عادي،
      // بل نرجع فقط الرابط الجديد للتحويل الفوري (هذا حالة نادرة ومؤقتة، فلا داعي لتخزينها بنفس آلية المنتجات)
      if (data.status === "Redirected" && data.redirectedTo) {
        return { __redirectTo: data.redirectedTo };
      }

      if (data.createdAt && typeof data.createdAt.toDate === 'function') {
        data.createdAt = data.createdAt.toDate().toISOString();
      }
      if (data.updatedAt && typeof data.updatedAt.toDate === 'function') {
        data.updatedAt = data.updatedAt.toDate().toISOString();
      }

      const product = { id: docSnap.id, ...data };

      // 4. خزّن في KV للأبد
      await kvSet(cacheKey, product);

      return product;
    }
  } catch (error) {
    console.error("Error fetching product:", error);
  }
  return null;
});

// 1. الجزء الخاص بـ Metadata
export async function generateMetadata({ params }) {
  const { id } = await params; // 🔥 Next.js 15 Fix
  const product = await getProductData(id);

  // 🔥 المنتج تم نقله لرابط جديد — نوجّه محركات البحث/فيسبوك للرابط الصحيح فوراً
  if (product?.__redirectTo) {
    return {
      title: "إعادة توجيه... | WIND",
      alternates: { canonical: `https://windeg.com/products/${product.__redirectTo}` },
    };
  }

  // منتج غير موجود: notFound() هنا (مش جوّا الصفحة بس) عشان الحالة تتحدد قبل
  // ما الرد يبدأ يتبعت. مفيش loading.js على المسار (اتشال في #223)، فالصفحة
  // بتحل بياناتها قبل أي flush والـstatus بيطلع 404 صح. الـskeleton اللي جوّا
  // الصفحة <Suspense> بيعرض بعد ما المنتج يتأكد إنه موجود، فمش بيأثر على الحالة.
  if (!product) notFound();

  // عنوان ووصف SEO من خانات الإدارة (seo.title/seo.description) — قرار إسلام:
  // النصوص تعيش في لوحة التحكم لسهولة التغيير، مش في الكود.
  const finalTitle = buildSeoTitle(product.seo?.title, product.title);
  
  // تنظيف الوصف الأساسي من الـ HTML كبديل آمن لو مفيش وصف سيو
  const cleanFallbackDesc = product.description 
    ? String(product.description).replace(/<[^>]+>/g, '').substring(0, 160) 
    : `اكتشف ${product.title} من WIND Shopping، بتصميم عصري وجودة مختارة بعناية لتناسب أسلوبك.`;
    
  const finalDescription = product.seo?.description || cleanFallbackDesc;

  const ogImage = product.images?.[0] || product.mainImage || "";
  return {
    title: finalTitle,
    description: finalDescription,
    keywords: product.tags ? product.tags.split(',').map(tag => tag.trim()) : [],
    // منتج مسودة/غير نشط: الصفحة تفتح للمعاينة لكن جوجل ما يفهرسهاش
    ...(isProductVisible(product) ? {} : { robots: { index: false, follow: false } }),
    alternates: { canonical: `https://windeg.com/products/${encodeURIComponent(id)}` },
    openGraph: {
      title: finalTitle,
      description: finalDescription,
      url: `https://windeg.com/products/${encodeURIComponent(id)}`,
      siteName: 'WIND',
      ...(ogImage ? { images: [{ url: ogImage }] } : {}),
      type: 'website',
    },
  };
}

// 2. الصفحة الرئيسية
export default async function Page({ params, searchParams }) {
  const { id } = await params; // 🔥 Next.js 15 Fix
  const sParams = await searchParams; // 🔥 Next.js 15 Fix
  const sourceCat = sParams?.cat;
  // ?color= بيختار لون الـ variant مسبقاً (رابط إعلان/كتالوج للون بعينه).
  // التحقق إنه لون حقيقي من ألوان المنتج بيحصل في ProductView، وهنا بنمرر
  // القيمة الخام بس. الصفحة أصلاً بتقرأ searchParams عشان cat، فمفيش تكلفة
  // ديناميكية جديدة.
  const colorParam = Array.isArray(sParams?.color) ? sParams.color[0] : sParams?.color;
  const requestedColor = typeof colorParam === "string" ? colorParam : "";
  const product = await getProductData(id);

  // 🔥 المنتج تم نقله لرابط جديد (handle تغيّر من الإدارة) — تحويل 301 فوري
  // يحافظ على فهرسة محركات البحث وفعالية الإعلانات القديمة بدل عرض صفحة فاضية.
  // بنحافظ على ?color= و?cat= عشان اختيار اللون والـ breadcrumb ما يضيعوش
  // مع التحويل.
  if (product?.__redirectTo) {
    const preserved = new URLSearchParams();
    if (typeof sourceCat === "string" && sourceCat) preserved.set("cat", sourceCat);
    if (requestedColor) preserved.set("color", requestedColor);
    const query = preserved.toString();
    redirect(`/products/${product.__redirectTo}${query ? `?${query}` : ""}`);
  }

  if (!product) notFound();

  // المنتج اتأكد إنه موجود، والحالة (200/404/301) اتحددت خلاص قبل أي flush.
  // من هنا بنبعت الهيكل + الـskeleton فورًا، والباقي (الإعدادات + الإحصائيات +
  // JSON-LD + رندر ProductView) بيكمّل على نفس الرد جوّا <Suspense>.
  // كده المستخدم بيشوف skeleton أثناء التحميل زي الأول، من غير ما نرجّع مشكلة
  // «منتج مش موجود بيرجع 200» اللي كانت بسبب loading.js.
  return (
    <Suspense fallback={<ProductPageSkeleton />}>
      <ProductPageContent
        id={id}
        product={product}
        sourceCat={sourceCat}
        requestedColor={requestedColor}
      />
    </Suspense>
  );
}

// محتوى صفحة المنتج: كل اللي محتاج قراءات إضافية أو رندر تقيل، بعيد عن قرار الحالة.
export async function ProductPageContent({ id, product, sourceCat, requestedColor }) {
  // البيانات المنظمة JSON-LD لمحركات البحث — البناء في seo-helpers (buildProductJsonLd)
  const availability = (() => {
    // Phase 6: availability من inventoryStatus — Golden Rule
    // fallback للمنتجات legacy بدون variants (AD-2)
    const variants = product.variants;
    if (variants && Array.isArray(variants) && variants.length > 0) {
      const anyPurchasable = variants.some(v => getVariantBehavior(v.inventoryStatus).canPurchase);
      return anyPurchasable ? "https://schema.org/InStock" : "https://schema.org/OutOfStock";
    }
    // legacy fallback: منتجات بدون variants
    const legacyAvailable = (Number(product.quantity) > 0 || product.sellOutOfStock === "Yes");
    return legacyAvailable ? "https://schema.org/InStock" : "https://schema.org/OutOfStock";
  })();

  // 🔥 SEO: shippingDetails — من نفس settings/siteSettings عبر getSiteSettingsServer()
  // (نفس دالة/كاش site_settings_v1 المستخدمة في layout.js — React cache() يمنع أي قراءة KV/Firestore
  // مكررة في نفس الـ request)، مش من product_${id} cache.
  const siteSettings = await getSiteSettingsServer();
  const shippingDetails = buildShippingDetailsJsonLd(siteSettings);
  // 🔥 SEO: نفس كائن سياسة الاسترجاع المنشور على مستوى المتجر، يُمرر كمان جوه كل Offer
  // (تقرير Merchant listings طلب hasMerchantReturnPolicy على مستوى offers).
  const returnPolicy = buildMerchantReturnPolicyJsonLd(siteSettings);

  // 🔥 SEO: aggregateRating — يُضاف فقط لو فيه بيانات تقييمات حقيقية فعلاً (KV أولاً، Firestore عند MISS فقط)
  const productStats = await getProductStatsServer(product.handle || id);

  // اختيار اللون من ?color= بيتحل على السيرفر، فالصورة اللي في HTML أول رسم
  // بتبقى صورة اللون المطلوب نفسه بدل ما تتبدّل بعد الـ hydration.
  const requestedSelection = resolveRequestedColorSelection(product, requestedColor);

  // 🔥 SEO: BreadcrumbList منفصل تماماً عن Product schema — ونفس الكاتيجوري بتتستخدم في category
  const breadcrumbCategory = getProductBreadcrumbCategory(product, sourceCat);
  const breadcrumbJsonLd = buildProductBreadcrumbJsonLd(product, id, breadcrumbCategory);

  const jsonLd = buildProductJsonLd(product, id, {
    availability,
    shippingDetails,
    returnPolicy,
    stats: productStats,
    category: breadcrumbCategory,
  });

  // تأمين أخير لضمان تمرير داتا نظيفة للواجهة
  const sanitizedProduct = JSON.parse(JSON.stringify(product));

  // منتج غير نشط (مسودة): لا JSON-LD لجوجل أصلاً، مع noindex في الـ metadata.
  const visible = isProductVisible(product);
  const jsonLdHtml = (data) => JSON.stringify(data).replace(/</g, "\\u003c");
  return (
    <>
      {visible && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(jsonLd) }}
        />
      )}
      {visible && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(breadcrumbJsonLd) }}
        />
      )}
      <ProductView
        initialProduct={sanitizedProduct}
        breadcrumbCategory={breadcrumbCategory}
        requestedColor={requestedColor}
        initialColorName={requestedSelection.color}
        initialColorImage={requestedSelection.image}
      />
    </>
  );
}