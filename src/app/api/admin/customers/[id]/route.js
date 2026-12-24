// ============================================
// 👤 ADMIN CUSTOMER DETAIL API — عميل واحد + طلباته
// ============================================
//
// صفحة تفاصيل العميل كانت تقرأ `Customers` و`Orders` من المتصفح،
// وقراءة الاثنين للمالك فقط في القواعد، فكانت تفشل لأي موظف.
// القراءة هنا بحساب الخدمة بنفس منطق الصفحة:
//   - العميل بمستنده، وإلا بأول مستند بنفس الإيميل
//   - طلباته بالإيميل، وإلا بالاسم كما هو مكتوب في الطلب
//
//   GET /api/admin/customers/{id} -> { success: true, customer, orders }

import { NextResponse } from "next/server";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

const ORDER_SCAN_LIMIT = 500;

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

export async function GET(request, context) {
  const auth = await verifyAdminPermission(request, "customers.view");
  if (!auth.ok) return authError(auth);

  const params = await context?.params;
  const rawId = String(params?.id || "");
  let decoded = rawId;
  try {
    decoded = decodeURIComponent(rawId);
  } catch {
    // معرّف غير مشفّر — نستخدمه كما هو
  }
  const customerId = decoded.trim();
  if (!customerId) {
    return NextResponse.json({ success: false, error: "invalid_customer_id" }, { status: 400 });
  }

  try {
    let customer = await serverOrderStore.getData("Customers", customerId);
    if (!customer) {
      const rows = await serverOrderStore.query("Customers", {
        filters: [{ field: "Email", op: "EQUAL", value: customerId }],
        limit: 1,
      });
      customer = rows?.[0]?.data || null;
    }
    if (!customer) {
      return NextResponse.json({ success: false, error: "customer_not_found" }, { status: 404 });
    }

    const email = String(customer.Email || customer.email || "").trim().toLowerCase();
    const name = `${customer["First Name"] || ""} ${customer["Last Name"] || ""}`.trim();
    let orders = [];
    if (email) {
      orders = await serverOrderStore.query("Orders", {
        filters: [{ field: "Email", op: "EQUAL", value: email }],
        limit: ORDER_SCAN_LIMIT,
      });
    } else if (name) {
      orders = await serverOrderStore.query("Orders", {
        filters: [{ field: "Billing Name", op: "EQUAL", value: name }],
        limit: ORDER_SCAN_LIMIT,
      });
    }

    return NextResponse.json({
      success: true,
      customer,
      orders: (orders || []).map((row) => ({ id: row.id, ...(row.data || {}) })),
    });
  } catch (error) {
    console.error("[admin/customers detail] failed:", error);
    return NextResponse.json({ success: false, error: "read_failed" }, { status: 503 });
  }
}
