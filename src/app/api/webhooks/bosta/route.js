// ============================================
// 📦 BOSTA STATUS WEBHOOK — POST /api/webhooks/bosta
// ============================================
//
// بوسطة بتبعت الحدث هنا كل ما حالة الشحنة تتغير. المسار بيعمل أربع
// حاجات بس:
//   1. يتأكد إن الطلب جاي من بوسطة (IP allowlist + سر مشترك).
//   2. يلاقي الطلب (رقم التتبع ← رقم الشحنة ← مرجع الطلب ← رقم المستند).
//   3. يخزّن حالة بوسطة ووقتها على الطلب، ويغيّر "Fulfillment Status"
//      لو الحالة مسموح لها ولسه مفيش تغيير يدوي أحدث.
//   4. يرد 200 على المكرر والقديم عشان بوسطة ما تعيدش الإرسال.
//
// ما بيمسّش Financial Status ولا Total ولا المخزون — الفلوس والإحصائيات
// مش شغل الويب هوك.
//
// متغيرات البيئة: BOSTA_WEBHOOK_SECRET (سر مشترك، إجباري).
// التوثيق: docs/bosta-webhook.md

import { NextResponse } from "next/server";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import {
  BOSTA_WEBHOOK_IPS,
  normalizeBostaEvent,
  planBostaEvent,
  safeEqual,
} from "@/lib/bostaWebhook";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";

export const dynamic = "force-dynamic";

const TRACKING_RE = /^\d{3,20}$/;

function reply(body, status = 200) {
  return NextResponse.json(body, { status });
}

// Cloudflare بيحط عنوان العميل الحقيقي في CF-Connecting-IP. لو الطلب
// جاي من غير الهيدر (اختبار محلي مثلًا) بنرجع سلسلة فاضية → مرفوض.
function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const forwarded = request.headers.get("x-forwarded-for") || "";
  return forwarded.split(",")[0].trim();
}

// البحث بالترتيب: رقم التتبع اللي سجّلناه عند الإرسال، ثم رقم شحنة
// بوسطة، ثم مرجع الطلب (الاسم أو رقم المستند). أول مطابقة بتفوز.
async function findOrder(event) {
  const filters = [];
  if (event.trackingNumber) {
    filters.push({ field: "bostaTrackingNumber", op: "EQUAL", value: event.trackingNumber });
  }
  if (event.deliveryId) {
    filters.push({ field: "bostaDeliveryId", op: "EQUAL", value: event.deliveryId });
  }
  if (event.businessReference) {
    filters.push({ field: "Name", op: "EQUAL", value: event.businessReference });
  }
  for (const filter of filters) {
    const rows = await serverOrderStore.query("Orders", { filters: [filter], limit: 1 });
    if (rows.length) return rows[0];
  }
  if (event.businessReference) {
    try {
      const record = await serverOrderStore.get("Orders", event.businessReference);
      if (record) return { id: event.businessReference, data: record.data, version: record.version };
    } catch (error) {
      if (!(error instanceof OrderStoreError && error.code === "INVALID_ORDER_DOCUMENT_ID")) throw error;
    }
  }
  return null;
}

async function writeEvent(orderId, version, data) {
  await serverOrderStore.commit([
    { collection: "Orders", id: orderId, data, version, merge: true },
  ]);
}

export async function POST(request) {
  // ——— 1. الحماية ———
  const ip = clientIp(request);
  if (!BOSTA_WEBHOOK_IPS.includes(ip)) {
    return reply({ ok: false, error: "ip_not_allowed" }, 403);
  }
  const secret = process.env.BOSTA_WEBHOOK_SECRET;
  if (!secret) {
    console.error(JSON.stringify({ event: "bosta_webhook", code: "WEBHOOK_NOT_CONFIGURED" }));
    return reply({ ok: false, error: "webhook_not_configured" }, 500);
  }
  const given = request.headers.get("authorization") || "";
  if (!safeEqual(given, secret)) {
    return reply({ ok: false, error: "unauthorized" }, 401);
  }

  // ——— 2. الحدث ———
  let body;
  try {
    body = await request.json();
  } catch {
    return reply({ ok: false, error: "invalid_json" }, 400);
  }
  const event = normalizeBostaEvent(body);
  if (!event) return reply({ ok: false, error: "invalid_event" }, 400);
  if (event.trackingNumber && !TRACKING_RE.test(event.trackingNumber)) {
    return reply({ ok: false, error: "invalid_event" }, 400);
  }

  // ——— 3. الطلب ———
  let order;
  try {
    order = await findOrder(event);
  } catch (error) {
    console.error(JSON.stringify({ event: "bosta_webhook", code: "ORDER_LOOKUP_FAILED" }));
    return reply({ ok: false, error: "lookup_failed" }, 503);
  }
  if (!order) {
    // مش بنرد 404: بوسطة هتفضل تعيد المحاولة على شحنة مش عندنا.
    console.warn(JSON.stringify({ event: "bosta_webhook", code: "ORDER_NOT_FOUND", trackingNumber: event.trackingNumber || null }));
    return reply({ ok: true, ignored: "order_not_found" });
  }

  // ——— 4. القرار والكتابة ———
  // تعارض النسخة = حد تاني كتب على الطلب في نفس اللحظة (موظف أو حدث
  // تاني). بنقرأ تاني ونقرر من جديد مرة واحدة، وبعدها بنرد 503 عشان
  // بوسطة تعيد المحاولة بدل ما الحدث يضيع.
  let current = order;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const plan = planBostaEvent(current.data || {}, event);
    if (plan.kind !== "apply") {
      // مكرر / قديم / شحنة اتلغى ارتباطها: 200 عشان بوسطة ما تعيدش الإرسال.
      return reply({ ok: true, ignored: plan.kind, state: event.state });
    }
    const data = { ...plan.data, bostaStateSyncedAt: getCairoTimestamp() };
    try {
      await writeEvent(current.id, current.version, data);
      console.log(JSON.stringify({
        event: "bosta_webhook",
        orderId: current.id,
        state: event.state,
        fulfillment: plan.fulfillment,
        storedOnly: plan.storedOnly,
      }));
      return reply({
        ok: true,
        state: event.state,
        fulfillment: plan.fulfillment,
        ...(plan.storedOnly ? { storedOnly: true } : {}),
      });
    } catch (error) {
      const conflict = error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT";
      if (!conflict || attempt === 1) {
        console.error(JSON.stringify({ event: "bosta_webhook", code: conflict ? "WRITE_CONFLICT" : "WRITE_FAILED" }));
        return reply({ ok: false, error: "write_failed" }, 503);
      }
      const fresh = await serverOrderStore.get("Orders", current.id);
      if (!fresh) return reply({ ok: true, ignored: "order_not_found" });
      current = { id: current.id, data: fresh.data, version: fresh.version };
    }
  }
  return reply({ ok: false, error: "write_failed" }, 503);
}
