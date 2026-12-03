import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { verifyLegacyCardPaid } from "@/lib/legacyCardPayment";
import { OrderStoreError } from "@/lib/serverOrderStore";

export const dynamic = "force-dynamic";

export async function POST(request) {
  const headers = { "Cache-Control": "no-store, private" };
  const limited = await enforceRateLimit(request, "CREATE_ORDER");
  if (limited) return limited;

  let body;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400, headers });
  }
  const { orderId, quoteToken } = body || {};
  if (typeof orderId !== "string" || orderId.startsWith("WIND-D-")) {
    return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400, headers });
  }

  try {
    const proof = await verifyLegacyCardPaid({ orderId, quoteToken });
    if (!proof.paid) {
      return NextResponse.json({
        status: proof.reason === "ORDER_NOT_FOUND" ? "not_found" : "pending",
        orderId,
      }, { headers });
    }
    return NextResponse.json({
      status: "paid",
      orderId,
      total: proof.quote.total,
      currency: "EGP",
    }, { headers });
  } catch (error) {
    const status = error instanceof OrderStoreError ? error.status : 503;
    const code = error instanceof OrderStoreError ? error.code : "LEGACY_STATUS_UNAVAILABLE";
    return NextResponse.json({ error: code }, { status, headers });
  }
}
