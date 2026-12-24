// ============================================
// 🧹 ADMIN CUSTOMERS BACKFILL — تصحيح بيانات العملاء القديمة
// ============================================
//
// زر "تصحيح البيانات القديمة" (fixOldData) كان يقرأ ويكتب كل `Customers`
// من المتصفح بـ batch. الآن القراءة والكتابة على السيرفر بحساب الخدمة،
// بنفس الشرط: أي عميل بلا last_active أو data_source مختلف يُصحَّح.
//
//   POST /api/admin/customers/backfill -> { success: true, updated }

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { adminWriteStore } from "@/lib/adminWriteStore";
import { AdminWriteError, backfillCustomers } from "@/lib/adminWrites";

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

  try {
    const result = await backfillCustomers({ store: adminWriteStore });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof AdminWriteError) {
      return NextResponse.json({ success: false, error: error.code }, { status: error.status });
    }
    console.error("[admin/customers backfill] failed:", error);
    return NextResponse.json({ success: false, error: "write_failed" }, { status: 503 });
  }
}
