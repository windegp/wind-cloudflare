// ============================================
// 🗑️ ADMIN — حذف مستند عميل واحد
// ============================================
//
//   POST /api/admin/customers/{id}/delete
//        body { identifier }            ← إيميل أو تليفون العميل نفسه
//        → { success, customerId, identifier, identifierType,
//            ordersOnDocument, auditId }
//
// الحذف **مستند العميل فقط** (قرار المالك ٢٨ ديسمبر ٢٠٢٦): الطلبات تفضل
// زي ما هي، وكذلك الإحصائيات والشحن وربط جوجل/الرقم والجلسات. المنطق في
// `customerDocumentDelete`، والكتابة هنا بحساب الخدمة.
//
// الحرّاس بالترتيب:
//   ١. جلسة أدمن (`customers.edit`) — غير الموثّق 401، وغير الموظف 403.
//   ٢. المالك فقط — نفس قاعدة الحذف العام (`bulk-delete`): أدمن بـ
//      `customers.edit` يُرفض 403 owner_only.
//   ٣. عميل واحد بالضبط: أي `ids`/`customerIds` في الجسم = 400 bulk_not_supported.
//   ٤. الطلب لازم يسمّي العميل (`identifier`)، والمعرّف لازم يطابق المستند
//      وإلا 409 identifier_mismatch.
//   ٥. المستند لازم يكون موجود (404) وأن يكون وحيدًا بنفس الإيميل/الهاتف
//      (409 ambiguous_customer_documents).
// لا wildcard ولا بحث بالاسم: معرّف حرفي واحد فقط.

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { ROLES } from "@/lib/rbac";
import { adminWriteStore } from "@/lib/adminWriteStore";
import { CustomerDeleteError, deleteCustomerDocument } from "@/lib/customerDocumentDelete";

export const dynamic = "force-dynamic";

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

function fail(code, status) {
  return NextResponse.json({ success: false, error: code }, { status });
}

export async function POST(request, context) {
  const auth = await verifyAdminPermission(request, "customers.edit");
  if (!auth.ok) return authError(auth);
  if (auth.role !== ROLES.OWNER) return fail("owner_only", 403);
  // صف التدقيق لازم يحمل من حذف: بلا uid مفيش تدقيق، فمفيش حذف.
  if (!auth.uid) return fail("missing_admin_uid", 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return fail("invalid_body", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("invalid_body", 400);
  // حذف واحد في الطلب الواحد. أي محاولة حذف جماعي تُرفض بصراحة.
  if (body.ids !== undefined || body.customerIds !== undefined || body.emails !== undefined) {
    return fail("bulk_not_supported", 400);
  }

  const params = await context?.params;
  let id = String(params?.id || "");
  try {
    id = decodeURIComponent(id);
  } catch {
    // معرّف غير مشفّر — نستخدمه كما هو
  }

  try {
    const result = await deleteCustomerDocument({
      store: adminWriteStore,
      customerId: id,
      identifier: body.identifier,
      actor: { uid: auth.uid, role: auth.role },
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof CustomerDeleteError) {
      return NextResponse.json(
        { success: false, error: error.code, details: error.details ?? null },
        { status: error.status },
      );
    }
    console.error("[admin/customers delete] failed:", error?.message || error);
    return fail("write_failed", 503);
  }
}
