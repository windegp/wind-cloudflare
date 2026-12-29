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
const NOT_FOUND = { found: false, message: "لا يوجد طلب مطابق لهذه البيانات. يُرجى مراجعة رقم الطلب ورقم الهاتف." };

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
    return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
  }

  try {
    if (displayNumber) {
      const index = await serverOrderStore.get(ORDER_NUMBER_COLLECTION, orderNumberIndexId(displayNumber));
      const indexedId = index?.data?.orderId;
      // الرقم قد يكون مخزّنًا نصًّا في مستند فهرس قديم: المقارنة بالرقم لا بالشكل.
      const indexMatches = Number(index?.data?.orderNumber) === displayNumber &&
        typeof indexedId === "string" && validDocId(indexedId);

      if (indexMatches && !DURABLE_ORDER_ID.test(indexedId)) {
        // طلب عادي (مش مسار الـdurable): الرقم مكتوب على مستند الطلب نفسه،
        // والتحقق بالهاتف زي أي مسار تاني. الأرقام قابلة للتعداد، فالهاتف
        // هو اللي بيأذن بالقراءة — مش الرقم ولا الفهرس.
        const order = await serverOrderStore.getData("Orders", indexedId);
        if (order && Number(order["Order Number"]) === displayNumber) {
          if (!isTrackableOrder(order) || !phoneMatchesOrder(phone, order)) {
            return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
          }
          return NextResponse.json({ found: true, order: toPublicOrder(order, indexedId) }, { headers: HEADERS });
        }
      } else if (indexMatches) {
        // Sequential numbers are enumerable. Authorize against the private canonical
        // phone, never a browser-writable Orders projection or the index alone.
        const canonical = await serverOrderStore.get(CHECKOUT_ATTEMPTS, indexedId);
        const source = canonical?.data;
        if (source && source.orderNumber === displayNumber) {
          const safeOrder = {
            "Order Number": source.orderNumber, Phone: source.customer?.phone, "Alternate Phone": source.customer?.altPhone,
            "Financial Status": source.status === "confirmed" ? "pending" : source.status,
            "Payment Method": source.paymentMethod, "Created at": source.createdAt,
            Total: source.financials?.total, Currency: source.financials?.currency,
            lineItems: source.financials?.lineItems,
          };
          if (!isTrackableOrder(safeOrder) || !phoneMatchesOrder(phone, safeOrder)) {
            return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
          }
          // Fulfilment stays in the dashboard projection; use only allowlisted status.
          // Service-account read (public read is being closed), same document as before.
          const projection = await serverOrderStore.getData("Orders", indexedId);
          if (projection) safeOrder["Fulfillment Status"] = projection["Fulfillment Status"];
          return NextResponse.json({ found: true, order: toPublicOrder(safeOrder, indexedId) }, { headers: HEADERS });
        }
      }

      // فهرس الرقم مستند إضافي، مش الطلب نفسه: لو غاب أو أشار لمستند ناقص،
      // التتبع ما يتقفلش على صاحب الطلب. استعلام واحد بنفس الرقم، وبنفس قواعد
      // التفويض: الهاتف هو الإذن، ومستند الـdurable الأساسي (لو الطلب منه) هو
      // المرجع للهاتف مش الإسقاط. التكلفة بتقع بس لما المسار السريع يفشل.
      const rows = await serverOrderStore.query("Orders", {
        filters: [{ field: "Order Number", op: "EQUAL", value: displayNumber }],
        limit: 1,
      });
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
      if (DURABLE_ORDER_ID.test(row.id)) {
        // نفس قاعدة الـdurable: رقم على مستند محاولة خاص، وهاتفها هي المرجع.
        const canonical = await serverOrderStore.get(CHECKOUT_ATTEMPTS, row.id);
        const source = canonical?.data;
        if (!source || source.orderNumber !== displayNumber) return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
        const safeOrder = {
          "Order Number": source.orderNumber, Phone: source.customer?.phone, "Alternate Phone": source.customer?.altPhone,
          "Financial Status": source.status === "confirmed" ? "pending" : source.status,
          "Payment Method": source.paymentMethod, "Created at": source.createdAt,
          Total: source.financials?.total, Currency: source.financials?.currency,
          lineItems: source.financials?.lineItems,
        };
        if (!isTrackableOrder(safeOrder) || !phoneMatchesOrder(phone, safeOrder)) return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
        const projection = await serverOrderStore.getData("Orders", row.id);
        if (projection) safeOrder["Fulfillment Status"] = projection["Fulfillment Status"];
        return NextResponse.json({ found: true, order: toPublicOrder(safeOrder, row.id) }, { headers: HEADERS });
      }
      if (!isTrackableOrder(row.data) || !phoneMatchesOrder(phone, row.data)) {
        return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
      }
      return NextResponse.json({ found: true, order: toPublicOrder(row.data, row.id) }, { headers: HEADERS });
    }
    // Service-account read (public read is being closed), same document as before.
    const order = await serverOrderStore.getData("Orders", orderNumber);
    if (!isTrackableOrder(order) || !phoneMatchesOrder(phone, order)) {
      return NextResponse.json(NOT_FOUND, { status: 404, headers: HEADERS });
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
