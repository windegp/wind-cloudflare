// ============================================
// 🔎 ADMIN BOSTA AREA SEARCH — بحث مناطق كل المحافظات
// ============================================
//
// بيغذّي حقل المدينة في صفحة الطلب اليدوي. الموظف بيكتب اسم المنطقة
// (مثل "سموحة") فيلاقيها في كل محافظات مصر، وكل اقتراح جاي معاه محافظته
// عشان الصفحة تحدد المحافظة أوتوماتيك.
//
//   GET /api/admin/bosta/area-search?q=سموحة[&limit=30]
//     -> { success, query, areas: [{ name, zone, governorate, cityId,
//          zoneId, districtId }], count, truncated }
//
// - صلاحية orders.view.
// - أقل من حرفين: رد فاضي من غير أي نداء لبوسطة.
// - حد للطلبات (READ) لأن كل طلب ممكن يبني فهرس المحافظات أول مرة.
// - قراءة فقط: مفيش أي كتابة على الطلب، والمعرّفات بترجع للأدمن بس.

import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import {
  AREA_DIRECTORY_LIMIT,
  AREA_DIRECTORY_MIN_QUERY,
  getAreaDirectory,
  searchAreaDirectory,
} from "@/lib/bostaAreaDirectory";

export const dynamic = "force-dynamic";

function fail(error, status) {
  return NextResponse.json({ success: false, error }, { status });
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) {
    return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
  }

  const limited = await enforceRateLimit(request, "READ");
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  const query = String(params.get("q") || "").trim().slice(0, 80);
  const limitParam = Number(params.get("limit"));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(Math.floor(limitParam), AREA_DIRECTORY_LIMIT) : AREA_DIRECTORY_LIMIT;

  if (query.length < AREA_DIRECTORY_MIN_QUERY) {
    return NextResponse.json(
      { success: true, query, areas: [], count: 0, truncated: false },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  }

  try {
    const entries = await getAreaDirectory();
    const { items, total, truncated } = searchAreaDirectory(entries, query, { limit });
    return NextResponse.json(
      { success: true, query, areas: items, count: items.length, total, truncated },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch {
    return fail("bosta_unavailable", 502);
  }
}
