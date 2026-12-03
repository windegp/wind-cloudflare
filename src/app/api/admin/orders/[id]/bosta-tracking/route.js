// ============================================
// 📦 ADMIN BOSTA TRACKING — تسجيل رقم تتبع بوسطة يدويًا
// ============================================
//
// مسار الإنقاذ: لو بوسطة أنشأت الشحنة فعلًا لكن كتابة رقم التتبع في
// Firestore فشلت (تعارض نسخة أو خطأ شبكة)، الشحنة موجودة عند بوسطة
// وضائعة من نظامنا. هذا المسار يسجّل رقم التتبع يدويًا بدل إنشاء
// شحنة ثانية — نفس ما يفعله زر الإرسال بعد نجاح بوسطة.
//
//   POST /api/admin/orders/[id]/bosta-tracking
//     body: { trackingNumber, deliveryId? }
//     -> { success, order }
//
// البوابات (fail-closed): صلاحية orders.edit، طلبات WIND فقط، الطلب
// ليس مع شركة شحن بالفعل، والحالة "جاهز للشحن" أو "تم الشحن" (حالة
// الإنقاذ بعد فشل الكتابة تبقى "جاهز للشحن").
//
// لا يتصل ببوسطة إطلاقًا: لا يتحقق من رقم التتبع عندهم (المفتاح قد
// يكون معطلًا وقت الإنقاذ). الموظف ينسخ الرقم من لوحة بوسطة أو من
// رسالة الخطأ التي عرضها الزر.

import { NextResponse } from "next/server";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import { resolveOrderDocId } from "@/lib/orderDocId";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

const TRACKING_RE = /^[0-9]{3,20}$/;
const DELIVERY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function fail(error, status, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status });
}

function authError(auth) {
  return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
}

export async function POST(request, { params }) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return authError(auth);

  const { id } = await params;
  const docId = resolveOrderDocId(id || "");

  let record;
  try {
    record = await serverOrderStore.get("Orders", docId);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "INVALID_ORDER_DOCUMENT_ID") {
      return fail("order_not_editable_source", 403);
    }
    console.error("[admin/orders/:id/bosta-tracking] load failed:", error?.message || error);
    return fail("bosta_tracking_failed", 500);
  }
  if (!record) return fail("order_not_found", 404);

  const order = record.data || {};
  const currentVersion = record.version;

  if (order.data_source !== "WIND_Web") {
    return fail("order_not_editable_source", 403);
  }
  if (order.bostaTrackingNumber || order.bostaDeliveryId || order.magexSubmittedAt || order.magexShipmentId) {
    return fail("order_already_with_shipper", 403);
  }
  const fulfillment = normalizeFulfillment(order["Fulfillment Status"]) || "unfulfilled";
  if (fulfillment !== "prepared" && fulfillment !== "shipped") {
    return fail("order_not_ready_to_ship", 403);
  }

  let body = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return fail("invalid_bosta_tracking", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_bosta_tracking", 400);
  }

  const trackingNumber = String(body.trackingNumber ?? "").trim();
  if (!TRACKING_RE.test(trackingNumber)) {
    return fail("invalid_bosta_tracking", 400);
  }
  const deliveryId = String(body.deliveryId ?? "").trim();
  if (deliveryId && !DELIVERY_ID_RE.test(deliveryId)) {
    return fail("invalid_bosta_tracking", 400);
  }

  const cairoNow = getCairoTimestamp();
  const historyEntry = {
    at: cairoNow,
    by: auth.uid,
    byRole: auth.role,
    trackingNumber,
    deliveryId: deliveryId || null,
    cod: null,
    manual: true,
    area: null,
  };
  const bostaHistory = [
    ...(Array.isArray(order.bostaHistory) ? order.bostaHistory : []),
    historyEntry,
  ].slice(-20);

  const writeData = {
    bostaTrackingNumber: trackingNumber,
    ...(deliveryId ? { bostaDeliveryId: deliveryId } : {}),
    bostaSubmittedAt: cairoNow,
    bostaSubmittedBy: auth.uid,
    bostaHistory,
    bostaSendLockedAtMs: null,
    bostaSendLockAt: null,
    bostaSendLockBy: null,
    "Fulfillment Status": "shipped",
  };

  try {
    await serverOrderStore.commit([
      { collection: "Orders", id: docId, data: writeData, version: currentVersion, merge: true },
    ]);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT") {
      return fail("order_write_conflict", 409);
    }
    console.error("[admin/orders/:id/bosta-tracking] commit failed:", error?.message || error);
    return fail("bosta_tracking_failed", 500);
  }

  let updated = { id: docId, ...order, ...writeData, _version: null };
  try {
    const fresh = await serverOrderStore.get("Orders", docId);
    if (fresh) updated = { id: docId, ...fresh.data, _version: fresh.version };
  } catch {
    // الرد بالبيانات المكتوبة كافٍ.
  }

  return NextResponse.json({ success: true, order: updated });
}
