// ============================================
// 🗑️ ADMIN ORDERS BULK DELETE — حذف طلبات + العدّادات معًا
// ============================================
//
// كان الحذف batch من المتصفح: حذف مستندات Orders وتحديث
// settings/siteSettings/counters في نفس الـ batch. الآن نفس العملية
// في commit واحد على السيرفر بحساب الخدمة، فتبقى ذرّية وتعمل لأي
// موظف يملك orders.edit.
//
//   POST /api/admin/orders/bulk-delete  body: { ids: string[] }
//   -> { success: true, deleted, counters: { orders, sales } }

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { ROLES } from "@/lib/rbac";
import { adminWriteStore } from "@/lib/adminWriteStore";
import { AdminWriteError, bulkDeleteOrders } from "@/lib/adminWrites";

export const dynamic = "force-dynamic";

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return authError(auth);
  // الحذف للمالك فقط: أي أدمن آخر يُرفض صراحةً (403) ولو كان يملك orders.edit.
  if (auth.role !== ROLES.OWNER) {
    return NextResponse.json({ success: false, error: "owner_only" }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "invalid_body" }, { status: 400 });
  }

  try {
    const result = await bulkDeleteOrders({ store: adminWriteStore, ids: body?.ids });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof AdminWriteError) {
      return NextResponse.json({ success: false, error: error.code }, { status: error.status });
    }
    console.error("[admin/orders bulk-delete] failed:", error);
    return NextResponse.json({ success: false, error: "write_failed" }, { status: 503 });
  }
}
