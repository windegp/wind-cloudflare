// ============================================
// 📦 ADMIN SEND TO BOSTA API — إرسال طلب يدويًا إلى بوسطة
// ============================================
//
// الزر اليدوي في صفحة تفاصيل الطلب. يبني شحنة بوسطة من الطلب
// وينشئها، ثم يسجّل رقم التتبع على الطلب ويقلب حالته إلى
// "تم الشحن" — نفس قاعدة Magex القائمة (أُرسل -> تم الشحن).
//
//   POST /api/admin/orders/[id]/send-to-bosta
//     body (كله اختياري): { cityId?, zoneId?, districtId?, zoneName?, districtName? }
//       اختيار يدوي من المنتقي عندما لا تطابق بذرة المناطق العنوان.
//       cityId اختياري: بيخلّي الموظف يختار مدينة غير مدينة المحافظة
//       (لازم من مدن بوسطة المعروفة، وإلا 400 invalid_bosta_payload).
//     -> { success, trackingNumber, deliveryId, order }
//     بلا منطقة محلولة: 400 bosta_zone_unmapped مع { cityId, cityName,
//       zoneId?, zoneName? } ليفتح المنتقي مفلترًا.
//
// البوابات (بالترتيب، fail-closed):
//   1. صلاحية orders.edit (المالك + الأدمن + موظف الطلبات).
//   2. طلبات WIND فقط (data_source === "WIND_Web").
//   3. الحالة "جاهز للشحن" (prepared) فقط — لا يُشحن طلب لم يُجهَّز.
//   4. ليس مع أي شركة شحن بعد: بلا bostaTrackingNumber /
//      bostaDeliveryId / magexSubmittedAt / magexShipmentId.
//   5. المنطقة محلولة (تلقائيًا أو باختيار يدوي) — لا تخمين.
//   6. مفتاح Bosta مضبوط في السيرفر (BOSTA_API_KEY).
//   7. إنستاباي غير مؤكد: لازم قرار صريح من الموظف مع الطلب
//      (instapayChoice): "collect" يروح بتحصيل إجمالي الطلب والحالة
//      تفضل معلّق، و"prepaid" تُسجَّل الحالة مدفوع ويتبعت بتحصيل صفر.
//      من غير قرار صالح: 400 bosta_instapay_choice_required.
//   8. قفل إرسال ذري (bostaSendLockedAtMs) يمنع شحنتين متزامنتين،
//      وينتهي من نفسه بعد ١٠ دقايق لو المحاولة فشلت في المنتصف.
// الكتابة بشرط النسخة المتفائل (409 عند التعارض) مثل مسار التعديل.
//
// المفتاح يُقرأ من متغير البيئة BOSTA_API_KEY (سر Cloudflare) فقط —
// لا يُقبل مفتاح من المتصفح أبدًا، ولا يُسجَّل في أي log.

import { NextResponse } from "next/server";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import {
  BostaError,
  bostaSendLockActive,
  instapayAwaitingConfirmation,
  isValidInstapayChoice,
  sendOrderToBosta,
} from "@/lib/bostaSend";
import { bostaAreaFields, findBostaCityById, resolveBostaArea, storedBostaArea } from "@/lib/bostaZones";
import { resolveDirectoryArea } from "@/lib/bostaCheckoutArea";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import { resolveOrderDocId } from "@/lib/orderDocId";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

// أول بناء لفهرس بوسطة ممكن ياخد ثواني؛ ده زر أدمن مش صفحة عميل.
const DIRECTORY_LOOKUP_TIMEOUT_MS = 8000;

function fail(error, status, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status });
}

function authError(auth) {
  return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
}

function bostaFail(error) {
  // لا نمرّر أي بيانات عميل أو حمولة — الرمز يكفي.
  if (error instanceof BostaError) {
    return fail(error.code, error.status, { ...error.details });
  }
  console.error(
    "[admin/orders/:id/send-to-bosta] send failed:",
    error?.message || error,
  );
  return fail("bosta_send_failed", 500);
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
    console.error("[admin/orders/:id/send-to-bosta] load failed:", error?.message || error);
    return fail("bosta_send_failed", 500);
  }
  if (!record) return fail("order_not_found", 404);

  const order = record.data || {};
  const currentVersion = record.version;

  // ——— البوابات ———
  // طلب تجريبي مايتحوّلش لشحنة حقيقية: بوسطة بتخصم فلوس وتحرّك بضاعة.
  // الرفض صريح للمستخدم بدل تخطّي صامت.
  if (order.isTest === true) {
    return fail("order_is_test", 409, { message: "ده طلب تجريبي. وضع التجربة مايتبعتش لبوسطة — اقفله من إعدادات التجربة لو ده طلب حقيقي." });
  }
  if (order.data_source !== "WIND_Web") {
    return fail("order_not_editable_source", 403);
  }
  const fulfillment = normalizeFulfillment(order["Fulfillment Status"]) || "unfulfilled";
  if (fulfillment !== "prepared") {
    return fail("order_not_ready_to_ship", 403);
  }
  if (
    order.bostaTrackingNumber ||
    order.bostaDeliveryId ||
    order.magexSubmittedAt ||
    order.magexShipmentId
  ) {
    return fail("order_already_with_shipper", 403);
  }
  let body = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return fail("invalid_bosta_payload", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_bosta_payload", 400);
  }

  // ——— قرار تحصيل إنستاباي ———
  // الطلب اللي اختار إنستاباي ولسه مش مسجّل مدفوع مش بيتبعت من غير قرار
  // صريح: "collect" (العميل هيدفع كاش عند الاستلام، والحالة تفضل معلّق)
  // أو "prepaid" (التحويل مؤكد: الحالة تتحول مدفوع، والتحصيل صفر).
  // القرار بيوصف الواقع؛ ما بيتمسّش الحالة غير في حالة "prepaid".
  const instapayNeedsChoice = instapayAwaitingConfirmation(order);
  const instapayChoice = instapayNeedsChoice ? String(body.instapayChoice || "").trim() : "";
  if (instapayNeedsChoice && !isValidInstapayChoice(instapayChoice)) {
    return fail("bosta_instapay_choice_required", 400);
  }
  const override =
    body.zoneId !== undefined || body.districtId !== undefined
      ? {
          zoneId: String(body.zoneId || ""),
          districtId: String(body.districtId || ""),
          zoneName: String(body.zoneName || ""),
          districtName: String(body.districtName || ""),
          city: body.cityId !== undefined ? findBostaCityById(body.cityId) : null,
        }
      : null;
  if (override && (!override.zoneId || !override.districtId)) {
    return fail("invalid_bosta_payload", 400);
  }
  if (override && body.cityId !== undefined && !override.city) {
    return fail("invalid_bosta_payload", 400);
  }

  // ——— حلّ المنطقة ———
  const resolved = resolveBostaArea({
    province: order["Shipping Province"],
    city: order["Shipping City"],
  });
  // معرّفات محفوظة على الطلب (من إرسال سابق أو من الشيك أوت): بتغلب
  // التخمين، واختيار الموظف اليدوي بيغلبها.
  const stored = override ? null : storedBostaArea(order);
  // محافظة مش معروفة: لازم الموظف يختار المدينة صراحة من المنتقي.
  if (!resolved && !override?.city && !stored) {
    return fail("bosta_zone_unmapped", 400);
  }
  let area;
  let areaSource = "auto";
  if (override) {
    areaSource = "admin";
    const cityPart = override.city
      ? { cityId: override.city.cityId, cityName: override.city.name }
      : {};
    // أسماء المنطقة/الحي الاحتياطية من الحل التلقائي بس لو نفس المدينة.
    const fallback = !override.city || override.city.cityId === resolved?.cityId ? resolved : null;
    area = {
      ...(resolved || {}),
      ...cityPart,
      zoneId: override.zoneId,
      zoneName: override.zoneName || fallback?.zoneName || null,
      districtId: override.districtId,
      districtName: override.districtName || fallback?.districtName || null,
      level: "manual",
    };
  } else if (stored) {
    area = stored;
    areaSource = String(order.bostaAreaSource || "") || "auto";
  } else if (resolved.level === "district") {
    area = resolved;
  } else {
    // مفيش مطابقة في البذرة: نجرب فهرس بوسطة الكامل، اسم المنطقة جوه نفس
    // المحافظة، ومطابقة واحدة بس. صفر أو أكتر من واحدة أو بوسطة واقعة =
    // نفس السلوك القديم والموظف يختار يدوي.
    const fromDirectory = await resolveDirectoryArea(
      { city: order["Shipping City"], governorate: order["Shipping Province"] },
      { timeoutMs: DIRECTORY_LOOKUP_TIMEOUT_MS },
    );
    if (!fromDirectory) {
      return fail("bosta_zone_unmapped", 400, {
        cityId: resolved.cityId,
        cityName: resolved.cityName,
        zoneId: resolved.zoneId,
        zoneName: resolved.zoneName,
      });
    }
    area = { ...fromDirectory, level: "directory" };
  }

  const apiKey = process.env.BOSTA_API_KEY;
  if (!apiKey) {
    return fail("bosta_not_configured", 500);
  }

  // ——— قفل الإرسال ———
  // أي محاولة متزامنة تانية بتفشل هنا قبل ما تلمس بوسطة (بدل ما تطلع
  // شحنتين لنفس الطلب). القفل القديم (أكثر من ١٠ دقايق) يُعتبر مهجورًا.
  if (bostaSendLockActive(order)) {
    return fail("order_send_in_progress", 409);
  }

  const releaseLock = async (version) => {
    if (!version) return;
    try {
      await serverOrderStore.commit([
        {
          collection: "Orders",
          id: docId,
          data: { bostaSendLockedAtMs: null, bostaSendLockAt: null, bostaSendLockBy: null },
          version,
          merge: true,
        },
      ]);
    } catch {
      // القفل القديم ينتهي من نفسه بعد ١٠ دقايق.
    }
  };

  try {
    await serverOrderStore.commit([
      {
        collection: "Orders",
        id: docId,
        data: {
          bostaSendLockedAtMs: Date.now(),
          bostaSendLockAt: getCairoTimestamp(),
          bostaSendLockBy: auth.uid,
        },
        version: currentVersion,
        merge: true,
      },
    ]);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT") {
      return fail("order_send_in_progress", 409);
    }
    console.error("[admin/orders/:id/send-to-bosta] lock failed:", error?.message || error);
    return fail("bosta_send_failed", 500);
  }

  // نسخة ما بعد القفل: كل الكتابات التالية مشروطة بيها.
  let lockedVersion = null;
  try {
    const locked = await serverOrderStore.get("Orders", docId);
    lockedVersion = locked?.version || null;
  } catch {
    lockedVersion = null;
  }
  if (!lockedVersion) {
    return fail("bosta_send_failed", 500);
  }

  // ——— الإرسال إلى بوسطة ———
  let sent;
  try {
    sent = await sendOrderToBosta({ order, area, apiKey, instapayChoice: instapayChoice || undefined });
  } catch (error) {
    await releaseLock(lockedVersion);
    return bostaFail(error);
  }

  // ——— الكتابة: رقم التتبع + قلب الحالة إلى "تم الشحن" ———
  const cairoNow = getCairoTimestamp();
  const historyEntry = {
    at: cairoNow,
    by: auth.uid,
    byRole: auth.role,
    trackingNumber: sent.trackingNumber,
    deliveryId: sent.deliveryId,
    cod: sent.cod ?? null,
    instapayChoice: instapayChoice || null,
    area: {
      cityName: area.cityName,
      zoneName: area.zoneName || null,
      districtName: area.districtName || null,
      level: area.level,
    },
  };
  const bostaHistory = [
    ...(Array.isArray(order.bostaHistory) ? order.bostaHistory : []),
    historyEntry,
  ].slice(-20);

  const writeData = {
    bostaTrackingNumber: sent.trackingNumber,
    bostaDeliveryId: sent.deliveryId,
    bostaSubmittedAt: cairoNow,
    bostaSubmittedBy: auth.uid,
    bostaHistory,
    ...bostaAreaFields(area, areaSource),
    bostaSendLockedAtMs: null,
    bostaSendLockAt: null,
    bostaSendLockBy: null,
    "Fulfillment Status": "shipped",
    // "العميل حوّل بالفعل": التحويل مؤكد، فالحالة بتتسجّل مدفوع في نفس
    // الكتابة اللي بتسجّل رقم التتبع — بعد نجاح إنشاء الشحنة فقط.
    ...(instapayChoice === "prepaid"
      ? { "Financial Status": "paid", "Status Updated At": cairoNow }
      : {}),
  };

  try {
    await serverOrderStore.commit([
      { collection: "Orders", id: docId, data: writeData, version: lockedVersion, merge: true },
    ]);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT") {
      // الشحنة أُنشئت في بوسطة فعلًا، لكن كتابة التتبع تعارضت.
      // نرجع رقم التتبع ليُسجَّل يدويًا بدل إنشاء شحنة ثانية.
      return NextResponse.json(
        {
          success: false,
          error: "order_write_conflict",
          trackingNumber: sent.trackingNumber,
          deliveryId: sent.deliveryId,
        },
        { status: 409 },
      );
    }
    console.error("[admin/orders/:id/send-to-bosta] commit failed:", error?.message || error);
    return NextResponse.json(
      {
        success: false,
        error: "bosta_send_failed",
        trackingNumber: sent.trackingNumber,
        deliveryId: sent.deliveryId,
      },
      { status: 500 },
    );
  }

  let updated = { id: docId, ...order, ...writeData, _version: null };
  try {
    const fresh = await serverOrderStore.get("Orders", docId);
    if (fresh) updated = { id: docId, ...fresh.data, _version: fresh.version };
  } catch {
    // الرد بالبيانات المكتوبة كافٍ.
  }

  return NextResponse.json({
    success: true,
    trackingNumber: sent.trackingNumber,
    deliveryId: sent.deliveryId,
    order: updated,
  });
}
