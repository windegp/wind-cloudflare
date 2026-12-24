// ============================================
// 🗑️ ADMIN CUSTOMERS BULK DELETE — حذف عملاء بلا طلبات
// ============================================
//
// كان الحذف من المتصفح: قراءة الطلبات عبر /api/admin/orders ثم batch
// يحذف مسودات العميل ومستنده. الآن كل ذلك على السيرفر بحساب الخدمة،
// بنفس القاعدة: عميل عنده طلب حقيقي لا يُحذف، والذي تعذّر جلب طلباته
// يُتخطى (orders_unknown).
//
//   POST /api/admin/customers/bulk-delete  body: { ids: string[] }
//   -> { success: true, deleted, skipped: [{ id, reason }] }

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { ROLES } from "@/lib/rbac";
import { adminWriteStore } from "@/lib/adminWriteStore";
import { AdminWriteError, deleteCustomers } from "@/lib/adminWrites";

export const dynamic = "force-dynamic";

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, "customers.edit");
  if (!auth.ok) return authError(auth);
  // الحذف للمالك فقط: أي أدمن آخر يُرفض صراحةً (403) ولو كان يملك customers.edit.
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
    const result = await deleteCustomers({ store: adminWriteStore, ids: body?.ids });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof AdminWriteError) {
      return NextResponse.json({ success: false, error: error.code }, { status: error.status });
    }
    console.error("[admin/customers bulk-delete] failed:", error);
    return NextResponse.json({ success: false, error: "write_failed" }, { status: 503 });
  }
}
