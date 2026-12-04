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
  listGovernorateAreas,
  searchAreaDirectory,
} from "@/lib/bostaAreaDirectory";
import { normalizeAreaQuery } from "@/lib/bostaAreaSearch";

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

  const governorate = String(params.get("governorate") || "").trim().slice(0, 60);
  const canSearch = query.length >= AREA_DIRECTORY_MIN_QUERY;
  // مفيش حاجة نرجّعها: نص قصير من غير محافظة — رد فاضي من غير أي نداء لبوسطة.
  if (!canSearch && !governorate) {
    return NextResponse.json(
      { success: true, query, source: "none", areas: [], count: 0, truncated: false },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  }

  try {
    const entries = await getAreaDirectory();
    // scope=governorate: الاقتراحات من المحافظة المختارة الأول، ولو مفيش
    // مطابقة جواها بنجيب من كل المحافظات (fallback).
    if (governorate && params.get("scope") === "governorate") {
      const wanted = normalizeAreaQuery(governorate);
      const inGovernorate = entries.filter(
        (entry) => normalizeAreaQuery(entry?.governorate || "") === wanted,
      );
      let scopedResult = canSearch
        ? searchAreaDirectory(inGovernorate, query, { limit })
        : { items: [], total: 0, truncated: false };
      // مفيش مطابقة جوه المحافظة المختارة: بنرجّع مطابقات كل المحافظات
      // (كل صف معاه محافظته) وبنعلّم الرد fallback عشان الواجهة توضّح للعميل.
      // مفيش حاجة بتتطبّق من غير ضغطته. ولو مفيش مطابقة في أي مكان، القايمة فاضية.
      let fallback = false;
      if (canSearch && scopedResult.items.length === 0) {
        scopedResult = searchAreaDirectory(entries, query, { limit });
        fallback = scopedResult.items.length > 0;
      }
      return NextResponse.json(
        {
          success: true,
          query,
          source: fallback ? "governorate-scope-fallback" : "governorate-scope",
          fallback,
          areas: scopedResult.items.map(publicArea),
          count: scopedResult.items.length,
          total: scopedResult.total,
          truncated: scopedResult.truncated,
        },
        { headers: { "Cache-Control": "no-store, private" } },
      );
    }
    let result = canSearch
      ? searchAreaDirectory(entries, query, { limit })
      : { items: [], total: 0, truncated: false };
    let source = "query";
    // مفيش مطابقة للكتابة (نص إنجليزي جاي من تعبئة تلقائية مثلًا): نعرض
    // مناطق المحافظة الحالية بدل قايمة فاضية، من غير أي رسالة خطأ.
    if (result.items.length === 0 && governorate) {
      result = listGovernorateAreas(entries, governorate, { limit });
      source = "governorate";
    }
    return NextResponse.json(
      {
        success: true,
        query,
        source,
        areas: result.items.map(publicArea),
        count: result.items.length,
        total: result.total,
        truncated: result.truncated,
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
