// ============================================
// 🗺️ ADMIN BOSTA DISTRICTS API — مناطق بوسطة لمنتقي الشحن
// ============================================
//
// يغذّي منتقي المنطقة في صفحة تفاصيل الطلب بقوائم بوسطة الحيّة
// (zone + district) لمدينة معينة، ليختار الموظف الحي يدويًا عندما
// لا تطابق بذرة المناطق العنوان تلقائيًا. قراءة فقط — لا مفتاح
// مطلوب (نقطة بوسطة عامة)، والصلاحية orders.view.
//
//   GET /api/admin/bosta/districts?cityId=<bosta-city-id>
//     -> { success, cityId, districts: [{ zoneId, zoneName,
//          zoneOtherName, districtId, districtName, districtOtherName }] }
//     (الأحياء المتاح التوصيل إليها فقط.) مع source: fresh | cache | stale
//     و stale: true لما بوسطة مش متاحة والقائمة من آخر نسخة محفوظة
//     (src/lib/bostaDistrictCache.js).

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { getBostaDistricts } from "@/lib/bostaDistrictCache";
import { findBostaCityById } from "@/lib/bostaZones";

export const dynamic = "force-dynamic";

function fail(error, status) {
  return NextResponse.json({ success: false, error }, { status });
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) {
    return fail(
      auth.reason || "unauthorized",
      auth.status === 403 ? 403 : 401,
    );
  }

  const cityId = String(
    new URL(request.url).searchParams.get("cityId") || "",
  ).trim();
  // مدن بوسطة المعروفة فقط (28): بيمنع تخزين ids عشوائية في الكاش.
  if (!cityId || !/^[A-Za-z0-9_-]{1,64}$/.test(cityId) || !findBostaCityById(cityId)) {
    return fail("invalid_city_id", 400);
  }

  try {
    const { districts, source } = await getBostaDistricts(cityId);
    return NextResponse.json({
      success: true,
      cityId,
      districts,
      source,
      stale: source === "stale",
    });
  } catch {
    return fail("bosta_unavailable", 502);
  }
}
