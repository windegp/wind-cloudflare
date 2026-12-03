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
//     (الأحياء المتاح التوصيل إليها فقط.)

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { BOSTA_API_BASE } from "@/lib/bostaSend";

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
  if (!cityId || !/^[A-Za-z0-9_-]{1,64}$/.test(cityId)) {
    return fail("invalid_city_id", 400);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      `${BOSTA_API_BASE}/cities/${encodeURIComponent(cityId)}/districts`,
      { signal: controller.signal },
    );
    if (!response.ok) {
      return fail("bosta_unavailable", 502);
    }
    const body = await response.json().catch(() => ({}));
    const rows = Array.isArray(body?.data) ? body.data : [];
    const districts = rows
      .filter((row) => row && row.dropOffAvailability !== false)
      .map((row) => ({
        zoneId: String(row.zoneId || ""),
        zoneName: String(row.zoneName || ""),
        zoneOtherName: String(row.zoneOtherName || ""),
        districtId: String(row.districtId || ""),
        districtName: String(row.districtName || ""),
        districtOtherName: String(row.districtOtherName || ""),
      }))
      .filter((row) => row.zoneId && row.districtId);
    return NextResponse.json({ success: true, cityId, districts });
  } catch {
    return fail("bosta_unavailable", 502);
  } finally {
    clearTimeout(timeout);
  }
}
