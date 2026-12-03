// ============================================
// 🔓 ADMIN BOSTA UNLINK — فك ارتباط شحنة بوسطة
// ============================================
//
// لما الشحنة تتلغي أو تتمسح من ناحية بوسطة، رقم التتبع بيفضل على الطلب
// ويمنع أي إرسال جديد للأبد. المسار ده بيفك الارتباط بأمان:
//
//   POST /api/admin/orders/[id]/bosta-unlink
//     body: { reason: string (إجباري), terminate?: boolean (افتراضي true) }
//     -> { success, terminate, retryReference, order }
//
// البوابات (fail-closed):
//   1. صلاحية orders.edit.
//   2. طلبات WIND فقط.
//   3. لازم يكون فيه شحنة مرتبطة (رقم تتبع أو رقم شحنة).
//   4. ممنوع على طلب خلص خلاص: شحنة "تم التسليم" / "مرتجع" / "مفقود" /
//      "تالف" (أو حالة
//      الطلب نفسه كده) — فك الارتباط بيمسح أثر الحالة، والقرار هنا لبني
//      آدم من حالة الطلب مش من زرار الفك.
//   5. ممنوع وسط إرسال شغال (قفل بوسطة ساري).
//   6. سبب إجباري — بيتسجل في التاريخ.
//
// بوسطة: بنحاول نلغي الشحنة عندهم لو المستخدم طلب كده، لكن فشل
// الإلغاء (أو الشحنة مش موجودة 404) ما بيفشّلش فك الارتباط — المهم
// يبقى الطلب نظيف عندنا. النتيجة بتتسجل في التاريخ.
//
// الكتابة بشرط النسخة المتفائل (409 عند التعارض). Financial Status
// ما بيتغيّرش أبدًا.

import { NextResponse } from "next/server";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { bostaReferenceForOrder, terminateBostaDelivery } from "@/lib/bostaSend";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import {
  UNLINK_BLOCKED_DAMAGED,
  UNLINK_BLOCKED_DELIVERED,
  UNLINK_BLOCKED_LOST,
  UNLINK_BLOCKED_RETURNED,
  unlinkBlockedReason,
} from "@/lib/bostaWebhook";
import { resolveOrderDocId } from "@/lib/orderDocId";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

// رسايل عربية للـ409 النهائي — الواجهة بتعرضها زي ما هي.
const UNLINK_BLOCKED_MESSAGES = {
  [UNLINK_BLOCKED_DELIVERED]: "الشحنة دي اتسلّمت خلاص — فك الارتباط مش مسموح لحالة نهائية.",
  [UNLINK_BLOCKED_RETURNED]: "الشحنة دي رجعت خلاص — فك الارتباط مش مسموح لحالة نهائية.",
  [UNLINK_BLOCKED_LOST]: "الشحنة دي مسجلة مفقودة عند بوسطة — فك الارتباط مش مسموح، لازم قرار منك على الطلب.",
  [UNLINK_BLOCKED_DAMAGED]: "الشحنة دي مسجلة تالفة عند بوسطة — فك الارتباط مش مسموح، لازم قرار منك على الطلب.",
};

const CLEARED_FIELDS = {
  bostaTrackingNumber: null,
  bostaDeliveryId: null,
  bostaSubmittedAt: null,
  bostaSubmittedBy: null,
  bostaState: null,
  bostaStateName: null,
  bostaStateLabel: null,
  bostaStateUpdatedAt: null,
  bostaStateEventKey: null,
  bostaStateSyncedAt: null,
  bostaType: null,
  bostaExceptionReason: null,
  bostaExceptionCode: null,
  bostaCollectedCod: null,
  bostaNumberOfAttempts: null,
  bostaSendLockedAtMs: null,
  bostaSendLockAt: null,
  bostaSendLockBy: null,
};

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
    console.error("[admin/orders/:id/bosta-unlink] load failed:", error?.message || error);
    return fail("bosta_unlink_failed", 500);
  }
  if (!record) return fail("order_not_found", 404);

  const order = record.data || {};
  const currentVersion = record.version;

  if (order.data_source !== "WIND_Web") {
    return fail("order_not_editable_source", 403);
  }

  const trackingNumber = String(order.bostaTrackingNumber || "").trim();
  const deliveryId = String(order.bostaDeliveryId || "").trim();
  if (!trackingNumber && !deliveryId) {
    return fail("order_has_no_shipment", 400);
  }
  const blocked = unlinkBlockedReason(order);
  if (blocked) {
    return fail(blocked, 409, { message: UNLINK_BLOCKED_MESSAGES[blocked] });
  }
  if (Number(order.bostaSendLockedAtMs) > 0 && Date.now() - Number(order.bostaSendLockedAtMs) < 10 * 60 * 1000) {
    return fail("order_send_in_progress", 409);
  }

  let body = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return fail("invalid_bosta_unlink", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_bosta_unlink", 400);
  }
  const reason = String(body.reason ?? "").trim();
  if (reason.length < 4 || reason.length > 300) {
    return fail("invalid_bosta_unlink_reason", 400);
  }
  const shouldTerminate = body.terminate !== false;

  // ——— بوسطة: إلغاء الشحنة (اختياري، وفشله ما بيفشّلش فك الارتباط) ———
  let terminateOutcome = "skipped";
  if (shouldTerminate) {
    const apiKey = process.env.BOSTA_API_KEY;
    if (!apiKey) {
      terminateOutcome = "skipped_no_key";
    } else if (!trackingNumber) {
      terminateOutcome = "skipped_no_tracking_number";
    } else {
      try {
        const result = await terminateBostaDelivery(trackingNumber, { apiKey });
        terminateOutcome = result.outcome;
      } catch {
        terminateOutcome = "failed";
      }
    }
  }

  // ——— الكتابة ———
  const historyEntry = {
    at: getCairoTimestamp(),
    by: auth.uid,
    byRole: auth.role,
    action: "unlinked",
    trackingNumber: trackingNumber || null,
    deliveryId: deliveryId || null,
    reason,
    terminate: terminateOutcome,
  };
  const bostaHistory = [...(Array.isArray(order.bostaHistory) ? order.bostaHistory : []), historyEntry].slice(-20);

  // أرقام الشحنات المفكوكة: الويب هوك بيتجاهل أي حدث متأخر عليها، وإلا
  // رجع يكتب حالة على طلب بقى من غير شحنة.
  const unlinkedTracking = Array.from(
    new Set([...(Array.isArray(order.bostaUnlinkedTrackingNumbers) ? order.bostaUnlinkedTrackingNumbers : []), trackingNumber].filter(Boolean)),
  ).slice(-10);
  const unlinkedDeliveryIds = Array.from(
    new Set([...(Array.isArray(order.bostaUnlinkedDeliveryIds) ? order.bostaUnlinkedDeliveryIds : []), deliveryId].filter(Boolean)),
  ).slice(-10);

  // مرجع المحاولة اللي بنفكها (الاسم، أو Name-R2 …). بيتسجل عشان الويب
  // هوك يتجاهل أي حدث متأخر بيوصل بالمرجع لوحده.
  const unlinkedReference = bostaReferenceForOrder(order);
  const unlinkedReferences = Array.from(
    new Set([...(Array.isArray(order.bostaUnlinkedReferences) ? order.bostaUnlinkedReferences : []), unlinkedReference].filter(Boolean)),
  ).slice(-10);

  const retryCount = Number(order.bostaRetryCount) > 0 ? Math.floor(Number(order.bostaRetryCount)) + 1 : 1;

  const writeData = {
    ...CLEARED_FIELDS,
    bostaHistory,
    bostaUnlinkedTrackingNumbers: unlinkedTracking,
    bostaUnlinkedDeliveryIds: unlinkedDeliveryIds,
    bostaUnlinkedReferences: unlinkedReferences,
    bostaRetryCount: retryCount,
    bostaUnlinkedAt: historyEntry.at,
    bostaUnlinkedBy: auth.uid,
  };

  // رجوع لحالة "جاهز للشحن" فقط لو الحالة الحالية "تم الشحن" — أي حالة
  // نهائية (تم التسليم / مرتجع / ملغي) بتفضل زي ما هي، والقرار فيها
  // لبني آدم مش لفك الارتباط.
  const currentFulfillment = normalizeFulfillment(order["Fulfillment Status"]) || "unfulfilled";
  if (currentFulfillment === "shipped") {
    writeData["Fulfillment Status"] = "prepared";
    writeData.fulfillmentUpdatedAtMs = Date.now();
  }

  try {
    await serverOrderStore.commit([
      { collection: "Orders", id: docId, data: writeData, version: currentVersion, merge: true },
    ]);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT") {
      return fail("order_write_conflict", 409);
    }
    console.error("[admin/orders/:id/bosta-unlink] write failed:", error?.message || error);
    return fail("bosta_unlink_failed", 500);
  }

  return NextResponse.json({
    success: true,
    terminate: terminateOutcome,
    retryReference: bostaReferenceForOrder({ ...order, bostaRetryCount: retryCount }),
    order: {
      ...writeData,
      "Fulfillment Status": writeData["Fulfillment Status"] || order["Fulfillment Status"],
    },
  });
}
