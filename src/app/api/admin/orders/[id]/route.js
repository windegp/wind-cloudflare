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
import { adminWriteStore } from "@/lib/adminWriteStore";
import { AdminWriteError, applyOrderAction } from "@/lib/adminWrites";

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
    // المسودة المتروكة مش طلب: بنعلّمها صريح عشان الواجهة ما تعرضهاش
    // كطلب مكتمل (المعرّف `WIND-A-` أو الحالة `abandoned`).
    const isDraft = docId.startsWith("WIND-A-") || String(data["Financial Status"] || "") === "abandoned";
    return NextResponse.json({
      success: true,
      isDraft,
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

// ── تعديل الطلب (حالة التنفيذ/الدفع، ووقت رسائل واتساب) ──────────────
//
// كانت هذه الكتابات من المتصفح (updateDoc على Orders) وتعمل فقط لأن
// القواعد تسمح بأي كتابة. بعد إغلاق الكتابة العامة صارت هنا بحساب
// الخدمة، وبنفس الصلاحية (orders.edit) وبنفس الحقول التي كانت الصفحة
// تكتبها، وبلا أي تغيير في القواعد.
//
//   PATCH /api/admin/orders/{id}
//   body: { action: "fulfillment"|"payment"|"whatsapp_recovery"|"whatsapp_confirmation", value? }
//   -> { success: true, patch }
export async function PATCH(request, { params }) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return authError(auth);

  const { id } = await params;
  const docId = resolveOrderDocId(id || "");

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "invalid_body" }, { status: 400 });
  }

  try {
    const { patch, audit } = await applyOrderAction({
      store: adminWriteStore,
      orderId: docId,
      action: body?.action,
      value: body?.value,
      actor: { uid: auth.uid, role: auth.role },
    });
    return NextResponse.json({ success: true, patch, auditId: audit?.id || null });
  } catch (error) {
    if (error instanceof AdminWriteError) {
      return NextResponse.json({ success: false, error: error.code }, { status: error.status });
    }
    console.error("[admin/orders/:id] write failed:", error?.message || error);
    return NextResponse.json({ success: false, error: "write_failed" }, { status: 503 });
  }
}
