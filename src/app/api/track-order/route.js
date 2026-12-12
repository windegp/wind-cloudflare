import { serverOrderStore } from "@/lib/serverOrderStore";
import { parseDisplayNumber } from "@/lib/orderDisplayNumber";
import { validDocId } from "@/lib/docId";
import { CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import {
  ORDER_NUMBER_COLLECTION,
  orderNumberIndexId,
} from "@/lib/orderNumberAllocation";
import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import {
  isTrackableOrder,
  normalizeOrderNumber,
  phoneMatchesOrder,
  toPublicOrder,
} from "@/lib/orderTracking";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };
// معرّف مسار الـdurable (UUID بتاع كاشير). أي معرّف تاني على الفهرس
// معناه طلب عادي، والرقم بيتقرا من مستند الطلب.
const DURABLE_ORDER_ID = /^WIND-D-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Same answer for "no such order" and "wrong phone", so the endpoint cannot be used
// to find out which order numbers exist.
const NOT_FOUND = { found: false, message: "مش لاقيين طلب بالبيانات دي. راجع رقم الطلب ورقم الموبايل." };

// TEMPORARY DIAGNOSTIC - remove with the fix. Returns the same 404 body to
// everyone; the reason code and the values it read appear only for a caller
// that presents the debug header. No phone numbers, no customer fields.
const TRACK_DEBUG_HEADER = "x-track-debug";
const TRACK_DEBUG_TOKEN = "windeg-track-diag-7f3a91";

function notFound(request, reason, extra) {
  const body = { found: false, message: NOT_FOUND.message };
  if (request.headers.get(TRACK_DEBUG_HEADER) === TRACK_DEBUG_TOKEN) {
    body.reason = reason;
    if (extra) body.debug = extra;
  }
  return NextResponse.json(body, { status: 404, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: HEADERS });
  }
  const limited = await enforceRateLimit(request, "TRACK_ORDER");
  if (limited) return limited;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ found: false, message: "بيانات غير صحيحة" }, { status: 400, headers: HEADERS });
  }

  const displayNumber = parseDisplayNumber(body?.orderNumber);
  const orderNumber = normalizeOrderNumber(body?.orderNumber);
  const phone = String(body?.phone ?? "");
  if ((!orderNumber && !displayNumber) || phone.length > 30) {
    return notFound(request, "input");
  }

  try {
    if (displayNumber) {
      const index = await serverOrderStore.get(ORDER_NUMBER_COLLECTION, orderNumberIndexId(displayNumber));
      const resolved = index?.data?.orderId;
      if (index?.data?.orderNumber !== displayNumber || typeof resolved !== "string" ||
          !validDocId(resolved)) {
        return notFound(request, "index", {
          indexFound: Boolean(index),
          indexNumber: index?.data?.orderNumber ?? null,
          indexOrderId: typeof resolved === "string" ? String(resolved).slice(0, 80) : null,
        });
      }
      // طلب عادي (مش مسار الـdurable): الرقم مكتوب على مستند الطلب نفسه،
      // والتحقق بالهاتف زي أي مسار تاني. الأرقام قابلة للتعداد، فالهاتف
      // هو اللي بيأذن بالقراءة — مش الرقم ولا الفهرس.
      if (!DURABLE_ORDER_ID.test(resolved)) {
        const order = await serverOrderStore.getData("Orders", resolved);
        if (!order || Number(order["Order Number"]) !== displayNumber) {
          return notFound(request, "order", {
            indexOrderId: resolved,
            orderFound: Boolean(order),
            orderNumber: order?.["Order Number"] ?? null,
          });
        }
        if (!isTrackableOrder(order) || !phoneMatchesOrder(phone, order)) {
          return notFound(request, "gate", {
            indexOrderId: resolved,
            financialStatus: order["Financial Status"] ?? null,
            trackable: isTrackableOrder(order),
            phoneMatch: phoneMatchesOrder(phone, order),
          });
        }
        return NextResponse.json({ found: true, order: toPublicOrder(order, resolved) }, { headers: HEADERS });
      }
      // Sequential numbers are enumerable. Authorize against the private canonical
      // phone, never a browser-writable Orders projection or the index alone.
      const canonical = await serverOrderStore.get(CHECKOUT_ATTEMPTS, resolved);
      const source = canonical?.data;
      if (source?.orderNumber !== displayNumber) return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
      const safeOrder = {
        "Order Number": source.orderNumber, Phone: source.customer?.phone, "Alternate Phone": source.customer?.altPhone,
        "Financial Status": source.status === "confirmed" ? "pending" : source.status,
        "Payment Method": source.paymentMethod, "Created at": source.createdAt,
        Total: source.financials?.total, Currency: source.financials?.currency,
        lineItems: source.financials?.lineItems,
      };
      if (!isTrackableOrder(safeOrder) || !phoneMatchesOrder(phone, safeOrder)) return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
      // Fulfilment stays in the dashboard projection; use only allowlisted status.
      // Service-account read (public read is being closed), same document as before.
      const projection = await serverOrderStore.getData("Orders", resolved);
      if (projection) safeOrder["Fulfillment Status"] = projection["Fulfillment Status"];
      return NextResponse.json({ found: true, order: toPublicOrder(safeOrder, resolved) }, { headers: HEADERS });
    }
    // Service-account read (public read is being closed), same document as before.
    const order = await serverOrderStore.getData("Orders", orderNumber);
    if (!isTrackableOrder(order) || !phoneMatchesOrder(phone, order)) {
      return notFound(request, "id_gate", {
        orderFound: Boolean(order),
        financialStatus: order?.["Financial Status"] ?? null,
        trackable: isTrackableOrder(order),
        phoneMatch: phoneMatchesOrder(phone, order),
      });
    }
    return NextResponse.json({ found: true, order: toPublicOrder(order, orderNumber) }, { headers: HEADERS });
  } catch (error) {
    // كود الخطأ بس — بلا بيانات عميل ولا أرقام — عشان أي عطل زي ده يبان
    // في السجلات بدل ما يتحوّل لرسالة عامة بلا أثر.
    console.error(
      JSON.stringify({
        event: "track_order_failed",
        code: error && error.code ? error.code : "UNKNOWN",
      }),
    );
    return NextResponse.json(
      { found: false, message: "حصلت مشكلة مؤقتة. حاول تاني بعد شوية." },
      { status: 500, headers: HEADERS }
    );
  }
}
