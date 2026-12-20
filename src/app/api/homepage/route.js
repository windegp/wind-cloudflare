import { NextResponse } from 'next/server';
import { kvGet, kvSet } from '@/lib/kv-cache';
import { isProductHiddenFromListings } from '@/lib/inventoryHelpers';
import {
  HOMEPAGE_CACHE_KEY,
  chunkIds,
  enrichHomepageSections,
  homepageProductIds,
} from '@/lib/homepageSections';

export const dynamic = 'force-dynamic';

export async function GET() {
  // 1. جرب KV أولاً
  const cached = await kvGet(HOMEPAGE_CACHE_KEY);
  if (cached) {
    return NextResponse.json(
      { success: true, source: 'cache', data: cached },
      { headers: { 'X-Cache': 'HIT' } }
    );
  }

  // 2. جيب من Firebase — حمّل الـ SDK هنا بس (عند KV MISS الحقيقي)،
  // فطلبات الـ KV HIT لا تدفع ضريبة تشغيل Firebase.
  try {
    const { getDb } = await import("@/lib/firebase");
    const { doc, getDoc } = await import("firebase/firestore/lite");
    const db = getDb();
    const [layoutSnap, heroSnap] = await Promise.all([
      getDoc(doc(db, "homepage", "layout_config")),
      getDoc(doc(db, "homepage", "main-hero"))
    ]);

    const layoutData = layoutSnap.exists() ? layoutSnap.data() : { sections: [] };

    // Enrichment: manual sections store a snapshot at add time, so refresh
    // price, rating, product link AND image from the live product (see
    // @/lib/homepageSections). Firestore "in" queries cap at 30 ids, so
    // fetch in chunks — slicing to the first 30 would leave every card
    // past that stale once the homepage grows.
    if (layoutData.sections && layoutData.sections.length > 0) {
      const uniqueIds = homepageProductIds(layoutData.sections);

      if (uniqueIds.length > 0) {
        const { getDocs, collection, query, where, documentId } = await import('firebase/firestore/lite');
        const fetchByIds = async (collectionName, ids) => {
          const snaps = await Promise.all(
            chunkIds(ids, 30).map((chunk) =>
              getDocs(query(collection(db, collectionName), where(documentId(), "in", chunk)))
            )
          );
          return snaps.flatMap((snap) => snap.docs);
        };

        const productsById = {};
        // 🔥 Phase 8: منتجات SEASONAL (كل الـ variants SEASONAL) تُستبعَد من الصفحة الرئيسية
        const hiddenIds = new Set();
        // 🔥 Fix: رابط المنتج المحفوظ في Home Manager هو Snapshot وقت الإضافة فقط —
        // لو الأدمن غيّر رابط (handle) المنتج بعدين، الرابط القديم يفضل محفوظاً هنا
        // للأبد لحد ما حد يفتح Home Manager ويحفظ القسم تاني يدوياً. بدل الاعتماد على
        // ده، نحل أي تحويل (redirect) هنا بنفس طريقة صفحة المنتج بالظبط، فالرابط المعروض
        // في الصفحة الرئيسية يكون دايماً هو الرابط الحالي الصحيح، مهما كان المخزّن قديم.
        const redirectMap = {}; // originalProductId -> finalCanonicalId
        const redirectedStubIds = [];
        const recordProduct = (d) => {
          const data = d.data();
          productsById[d.id] = {
            price: data.price,
            compareAtPrice: data.compareAtPrice,
            images: data.images,
            mainImage: data.mainImage,
            mainImageUrl: data.mainImageUrl,
            image: data.image,
          };
          if (isProductHiddenFromListings(data.variants)) {
            hiddenIds.add(d.id);
          }
        };
        (await fetchByIds("products", uniqueIds)).forEach(d => {
          const data = d.data();
          if (data.status === "Redirected" && data.redirectedTo) {
            redirectMap[d.id] = data.redirectedTo;
            redirectedStubIds.push(data.redirectedTo);
          } else {
            recordProduct(d);
          }
        });

        // لو فيه منتجات اتحوّلت (redirect stubs)، اجيب بيانات المنتج الحقيقي (الجديد)
        // عشان السعر/الحالة/الصورة يكونوا صح كمان مش بس الرابط
        if (redirectedStubIds.length > 0) {
          (await fetchByIds("products", [...new Set(redirectedStubIds)])).forEach(recordProduct);
        }

        // Fetch review stats from ProductStats
        const statsById = {};
        (await fetchByIds("ProductStats", uniqueIds)).forEach(d => {
          const data = d.data();
          const total = data.totalCount || 0;
          statsById[d.id] = {
            reviewsCount: total,
            rating: total > 0 ? parseFloat((data.totalRatingSum / total).toFixed(1)) : 5
          };
        });

        layoutData.sections = enrichHomepageSections(layoutData.sections, {
          productsById,
          statsById,
          redirectMap,
          hiddenIds,
        });
      }
    }

    const firebaseData = {
      layout: layoutData,
      hero: heroSnap.exists() ? heroSnap.data() : { slides: [], categories: [] }
    };

    // 3. خزّن في KV
    await kvSet(HOMEPAGE_CACHE_KEY, firebaseData);

    return NextResponse.json(
      { success: true, source: 'firebase', data: firebaseData },
      { headers: { 'X-Cache': 'MISS' } }
    );

  } catch (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
