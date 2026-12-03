// ============================================
// 🔎 PUBLIC BOSTA AREAS API — اقتراحات مناطق الشيك آوت
// ============================================
//
// بيغذّي قائمة اقتراحات المناطق في صفحة الشيك آوت (العميل مش أدمن،
// فالصلاحية هنا عامة). قراءة فقط من قوائم بوسطة العامة عن طريق الكاش
// اللي في src/lib/bostaDistrictCache.js:
//   - نسخة طازجة 6 ساعات بدون نداء لبوسطة.
//   - لو بوسطة وقعت، آخر نسخة سليمة (حتى 7 أيام) بدل ما القائمة تختفي.
//
//   GET /api/bosta/areas?cityId=<bosta-city-id>
//     -> { success, cityId, areas: [{ name, zone }], count, stale }
//
// الرد بيحمل أسماء بس — مفيش أي معرّفات، لأن الشيك آوت مابيخزّنش
// معرّفات مناطق. الـcityId لازم يكون واحد من مدن بوسطة الـ28 المعروفة
// (نفس تحقق /api/admin/bosta/districts) عشان الكاش مايتلوثش بمدن
// عشوائية، والرد بيتكاش على الحافة.

import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { getBostaDistricts } from "@/lib/bostaDistrictCache";
import { toAreaSuggestions } from "@/lib/bostaAreaNames";
import { findBostaCityById } from "@/lib/bostaZones";

export const dynamic = "force-dynamic";

// قوائم بوسطة بتتغير نادرًا: كاش قصير في المتصفح وكاش ساعة على الحافة.
const AREAS_CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const CITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function fail(error, status) {
  return NextResponse.json({ success: false, error }, { status });
}

export async function GET(request) {
  // حد لكل IP: الراوت ده عام، وأي موجة طلبات على نسخ باردة بتتحول لنداءات
  // بوسطة من IP بتاعنا. الحد سخي (المتصفح بيكاش نص ساعة لكل محافظة) والبلك
  // قصير (دقيقة)، فأي عميل حقيقي ما بيتأثرش.
  const limited = await enforceRateLimit(request, "BOSTA_AREAS");
  if (limited) return limited;

  const cityId = String(
    new URL(request.url).searchParams.get("cityId") || "",
  ).trim();
  // مدن بوسطة المعروفة فقط (28): بيمنع تخزين ids عشوائية في الكاش.
  if (!cityId || !CITY_ID_PATTERN.test(cityId) || !findBostaCityById(cityId)) {
    return fail("invalid_city_id", 400);
  }

  try {
    const { districts, source } = await getBostaDistricts(cityId);
    const areas = toAreaSuggestions(districts);
    return NextResponse.json(
      {
        success: true,
        cityId,
        areas,
        count: areas.length,
        stale: source === "stale",
      },
      { headers: { "Cache-Control": AREAS_CACHE_CONTROL } },
    );
  } catch {
    return fail("bosta_unavailable", 502);
  }
}
