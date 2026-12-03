// ============================================
// 🔎 PUBLIC BOSTA AREA SEARCH — بحث مناطق كل المحافظات (للعملاء)
// ============================================
//
// بيغذّي حقل المدينة في الشيك آوت. العميل بيكتب اسم المنطقة فيلاقيها في
// كل محافظات مصر، وكل اقتراح معاه محافظته عشان الصفحة تحدد المحافظة
// وتعمل quote جديد بسعر الشحن.
//
//   GET /api/bosta/area-search?q=سموحة[&limit=10]
//     -> { success, query, areas: [{ name, zone, governorate }], count,
//          total, truncated }
//
// - عام: مفيش تسجيل دخول (العميل بيكتب عنوانه).
// - معرّفات بوسطة (cityId/zoneId/districtId) مش بتترجع هنا — الشيك آوت
//   مش محتاجها، والسيرفر هو اللي بيحددها وقت إنشاء الطلب.
// - حد للطلبات (BOSTA_AREAS) لأن كل طلب ممكن يبني فهرس المحافظات أول مرة.
// - أقل من حرفين: رد فاضي من غير أي نداء لبوسطة.
// - قراءة فقط: مفيش أي كتابة.

import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import {
  AREA_DIRECTORY_MIN_QUERY,
  getAreaDirectory,
  searchAreaDirectory,
} from "@/lib/bostaAreaDirectory";

export const dynamic = "force-dynamic";

// الشيك آوت بيعرض اقتراحات أقل من الأدمن: العميل بيكمّل كتابة.
const CUSTOMER_LIMIT = 10;

const publicArea = (area) => ({
  name: area?.name || "",
  zone: area?.zone || "",
  governorate: area?.governorate || "",
});

export async function GET(request) {
  const limited = await enforceRateLimit(request, "BOSTA_AREAS");
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  const query = String(params.get("q") || "").trim().slice(0, 80);
  const requested = Number(params.get("limit"));
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), CUSTOMER_LIMIT)
      : CUSTOMER_LIMIT;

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
      {
        success: true,
        query,
        areas: items.map(publicArea),
        count: items.length,
        total,
        truncated,
      },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "bosta_unavailable" },
      { status: 502 },
    );
  }
}
