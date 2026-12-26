// ============================================
// 🔎 تشخيص قبول مفتاح كاشير من Cloudflare
// ============================================
//
// GET /api/admin/kashier-check?orderId=WIND-…
// محمي بجلسة أدمن (orders.view). يسأل كاشير عن طلب واحد ويعيد نتيجة السؤال
// ورمز كاشير فقط — **بلا مفتاح ولا بيانات عميل**، ولا شيء منها في اللوج.
// الغرض: التأكد أن مفتاح Kashier السري مقبول من بيئة Cloudflare.

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { lookupKashierOrder, LOOKUP_TIMEOUT_MS } from "@/lib/kashierOrderLookup";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const ORDER_ID = /^WIND-[A-Za-z0-9-]{8,100}$/;

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason || "unauthorized" }, { status: auth.status || 401, headers: HEADERS });
  }
  const orderId = String(new URL(request.url).searchParams.get("orderId") || "").trim();
  if (!ORDER_ID.test(orderId)) {
    return NextResponse.json({ error: "invalid_order_id" }, { status: 400, headers: HEADERS });
  }
  const configured = Boolean(process.env.KASHIER_SECRET_KEY);
  const result = await lookupKashierOrder({ orderId });
  return NextResponse.json({
    configured,
    outcome: result.outcome,
    orderFound: result.orderFound === true,
    kashierStatus: result.status || null,
    responseCode: result.responseCode || null,
    // دليل القرار: مسار كل قيمة استُخدمت وقيمتها، بلا أي بيانات عميل.
    evidence: result.evidence || null,
    httpStatus: result.httpStatus ?? null,
    timeoutMs: LOOKUP_TIMEOUT_MS,
  }, { headers: HEADERS });
}
