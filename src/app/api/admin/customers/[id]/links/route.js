// ============================================
// 🔗 ADMIN — ربط وفكّ ربط طلب بحساب عميل
// ============================================
//
//   GET  /api/admin/customers/{id}/links?orderId=WIND-D-…
//        → { link, audit: { rows, chain } }   بصلاحية customers.view
//   POST /api/admin/customers/{id}/links
//        body { orderId, action: "link"|"unlink", reason }
//        → { link, audit }                    بصلاحية customers.edit (مالك وأدمن)
//
// {id} هو معرّف مستند العميل في `Customers` (هاتف مُطبَّع أو بريد).
// الربط لا يثق بالواجهة: يُقرأ العميل من الخادم، ويُطبَّع هاتفه، ويُرفض أي
// طلب لا يطابق هاتفُ الطلب هاتفَ الحساب. والكتابة تمرّ من `orderLinks`
// وحدها: رابط + صف تدقيق في commit واحد، أو لا شيء.

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { linkOrder, unlinkOrder, readLink, readAuditHead, OrderLinkError } from "@/lib/orderLinks";
import { verifyAuditChain } from "@/lib/linkAudit";

export const dynamic = "force-dynamic";

const CUSTOMERS_COLLECTION = "Customers";

function authError(auth) {
  const status = auth.status === 403 ? 403 : auth.status === 429 ? 429 : 401;
  return NextResponse.json({ success: false, error: auth.reason || "unauthorized" }, { status });
}

function failure(error) {
  if (error instanceof OrderLinkError) {
    return NextResponse.json({ success: false, error: error.code, message: error.message }, { status: error.status });
  }
  console.error(JSON.stringify({ event: "order_link_failed", code: error?.code || "UNEXPECTED" }));
  return NextResponse.json({ success: false, error: "ORDER_LINK_UNAVAILABLE" }, { status: 503 });
}

async function resolveCustomer(id) {
  const customer = await serverOrderStore.getData(CUSTOMERS_COLLECTION, id).catch(() => null);
  if (!customer) return null;
  return { id, phone: normalizeAccountPhone(customer.Phone || customer.phone || id) };
}

export async function GET(request, { params }) {
  const auth = await verifyAdminPermission(request, "customers.view");
  if (!auth.ok) return authError(auth);

  const { id } = await params;
  const orderId = new URL(request.url).searchParams.get("orderId") || "";
  try {
    const customer = await resolveCustomer(id);
    if (!customer) return NextResponse.json({ success: false, error: "CUSTOMER_NOT_FOUND" }, { status: 404 });
    if (!orderId) return NextResponse.json({ success: true, customerId: customer.id, link: null, audit: null });
    const [link, head] = await Promise.all([readLink(orderId), readAuditHead(orderId)]);
    const rows = head.rows.map((row) => ({ id: row.id, ...row.data }));
    const chain = await verifyAuditChain(rows);
    return NextResponse.json({ success: true, customerId: customer.id, link: link || null, audit: { rows, chain } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request, { params }) {
  const auth = await verifyAdminPermission(request, "customers.edit");
  if (!auth.ok) return authError(auth);

  const { id } = await params;
  let body = {};
  try {
    body = await request.json();
  } catch (_) {
    return NextResponse.json({ success: false, error: "INVALID_JSON" }, { status: 400 });
  }

  const action = String(body?.action || "").trim();
  const orderId = String(body?.orderId || "").trim();
  const reason = String(body?.reason || "").trim().slice(0, 300);
  if (!["link", "unlink"].includes(action)) {
    return NextResponse.json({ success: false, error: "INVALID_ACTION" }, { status: 400 });
  }
  if (!reason) {
    return NextResponse.json({ success: false, error: "REASON_REQUIRED", message: "السبب مطلوب." }, { status: 400 });
  }

  try {
    const customer = await resolveCustomer(id);
    if (!customer) return NextResponse.json({ success: false, error: "CUSTOMER_NOT_FOUND" }, { status: 404 });

    const result = action === "link"
      ? await linkOrder({
        orderId,
        accountPhone: customer.phone,
        customerId: customer.id,
        method: "admin_manual",
        actorType: "admin",
        actorId: auth.uid || "",
        reason,
      })
      : await unlinkOrder({
        orderId,
        method: "admin_manual",
        actorType: "admin",
        actorId: auth.uid || "",
        reason,
      });

    const head = await readAuditHead(orderId);
    const rows = head.rows.map((row) => ({ id: row.id, ...row.data }));
    return NextResponse.json({
      success: true,
      linked: result.linked,
      replay: result.replay === true,
      link: result.link || null,
      audit: { rows, chain: await verifyAuditChain(rows) },
    });
  } catch (error) {
    return failure(error);
  }
}
