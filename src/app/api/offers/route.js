import { NextResponse } from 'next/server';
import { kvGet, kvSet } from '@/lib/kv-cache';

export const dynamic = 'force-dynamic';

// ⚠️ مفتاح كاش منفصل لكل بيئة — الـ preview والـ production بيخدموا مجموعات عروض
// مختلفة (وكمان ملف قواعد شحن مختلف)، فممنوع يشاركوا نفس الـ cache entry.
// الإبطال بيحذف المفتاحين معاً من /api/revalidate (type === 'offers').
const cacheKeyFor = (environment) => `offers_active_v1_${environment}`;
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

/**
 * GET /api/offers
 * بترجع العروض التلقائية المفعّلة فقط.
 * قسائم الشراء بكود لا تُرسل للمتصفح؛ التحقق منها يظل على السيرفر.
 * فلترة التواريخ (بتوقيت القاهرة) بتتم في offerEngine وقت الحساب.
 * أي فشل → قائمة فاضية، والسلة تشتغل بدون عروض زي ما هي.
 */
function isPreviewHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  const productionHosts = ["windeg.com", "www.windeg.com", "windeg.pages.dev"];
  return !productionHosts.includes(host);
}

export async function GET(request) {
  const environment = isPreviewHost(new URL(request.url).hostname) ? "preview" : "production";

  // 1. KV أولاً — من غير تحميل Firebase SDK خالص
  const cacheKey = cacheKeyFor(environment);
  const cached = await kvGet(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { 'Cache-Control': CACHE_CONTROL, 'X-Cache': 'HIT' } });
  }

  // 2. KV MISS — فحص كامل لمجموعة العروض، مرة واحدة بس، ثم تخزينها.
  // الـ SDK يُحمَّل هنا بس.
  try {
    const { getDb } = await import('@/lib/firebase');
    const { collection, doc, getDoc, getDocs } = await import('firebase/firestore/lite');
    const db = getDb();
    const [snap, shippingRuleSnap] = await Promise.all([
      getDocs(collection(db, 'offers')),
      getDoc(doc(db, "settings", `offerShippingRules_${environment}`)),
    ]);
    const offers = snap.docs
  .map((d) => ({ id: d.id, ...d.data() }))
  .filter((o) => o.active === true && (environment === "preview"
    ? o.environment === "preview"
    : o.environment !== "preview"))
  .map((offer) => {
    // قسائم الشراء: نرسل بيانات العرض اللازمة للبانر فقط.
    // لا نرسل couponCode أو config أو أي بيانات داخلية.
    if (offer.type === "coupon_fixed") {
      return {
        id: offer.id,
        type: offer.type,
        active: offer.active,
        startsAt: offer.startsAt || null,
        endsAt: offer.endsAt || null,
        displayText: offer.displayText || "",
        campaignLabel: offer.campaignLabel || "",
        description: offer.description || "",
        productScope: offer.productScope === "selected" ? "selected" : "all",
        productIds: Array.isArray(offer.productIds) ? offer.productIds : [],
        excludedProductIds: Array.isArray(offer.excludedProductIds)
          ? offer.excludedProductIds
          : [],
        excludeDiscounted: offer.excludeDiscounted === true,
      };
    }

    // باقي العروض تحتفظ بسلوكها الحالي دون تغيير.
    return offer;
  });

    const shippingRules = shippingRuleSnap.exists() ? shippingRuleSnap.data() : null;
    const payload = { success: true, offers, shippingRules };
    await kvSet(cacheKey, payload);
    return NextResponse.json(
      payload,
      { headers: { 'Cache-Control': CACHE_CONTROL, 'X-Cache': 'MISS' } }
    );
  } catch (err) {
    console.error('offers GET error:', err);
    return NextResponse.json({ success: false, offers: [], shippingRules: null }, { status: 500 });
  }
}
