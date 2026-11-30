// ============================================
// 📦 ADMIN ORDER DETAIL API — قراءة طلب واحد للموظفين
// ============================================
//
// صفحة تفاصيل الطلب كانت تقرأ Firestore مباشرة من المتصفح،
// وقواعد Firestore الحيّة تسمح بهذه القراءة للمالك فقط،
// فكان أي موظف غير المالك يرى "الطلب غير موجود أو تعذّر تحميله".
// القراءة هنا تتم عبر Service Account (firestoreAdminGet)
// فتتخطى القواعد؛ والدور يُفرض بـ verifyAdminPermission
// (orders.view) فقط — بلا أي تغيير في الـ Rules.
//
// لماذا firestoreAdminGet وليس serverOrderStore.get؟
// معرّفات طلبات Shopify تبدأ بـ "#" (مثل "#12345")، والـ regex
// الداخلي في serverOrderStore يرفض "#"، بينما firestoreAdminGet
// يستخدم encodeURIComponent فيقرؤها. والفكّ (decode) يتم بنفس
// دوال serverOrderStore لتبقى القيم المتداخلة (lineItems) سليمة.
//
//   GET /api/admin/orders/[id]
//       -> { success, order: { id, ...data, _version } }
//          و_version هو updateTime من Firestore — شرط تفاؤلي
//          لمسار التعديل (POST .../edit).

import { NextResponse } from "next/server";
import { firestoreAdminGet } from "@/lib/firestoreAdmin";
import { resolveOrderDocId } from "@/lib/orderDocId";
import { decodeOrderFields } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

function authError(auth) {
  const status = auth.status === 403 ? 403 : 401;
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status },
  );
}

export async function GET(request, { params }) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) return authError(auth);

  const { id } = await params;
  const docId = resolveOrderDocId(id || "");

  try {
    const restDoc = await firestoreAdminGet("Orders", docId);
    if (!restDoc) {
      return NextResponse.json(
        { success: false, error: "order_not_found" },
        { status: 404 },
      );
    }
    const data = decodeOrderFields(restDoc.fields || {});
    return NextResponse.json({
      success: true,
      order: { id: docId, ...data, _version: restDoc.updateTime || null },
    });
  } catch (error) {
    console.error("[admin/orders/:id] read failed:", error?.message || error);
    return NextResponse.json(
      { success: false, error: "order_read_failed" },
      { status: 500 },
    );
  }
}
