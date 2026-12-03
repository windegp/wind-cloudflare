// ============================================
// 📦 BOSTA WEBHOOK — حالة الشحنة من بوسطة
// ============================================
//
// بوسطة بتبعت POST على /api/webhooks/bosta كل ما حالة الشحنة تتغير
// (مش عند الإنشاء). مفيش توقيع في الـ payload، فالحماية:
//   1. Authorization header بقيمة سر مشترك (BOSTA_WEBHOOK_SECRET).
//   2. IP allowlist لعناوين بوسطة (docs.bosta.co/how-to/whitelisting).
//
// الوحدة دي pure: كل القرارات (تطبيع الـ payload، جدول الحالات، هل
// نغيّر حالة التجهيز ولا لأ) هنا ومتغطية باختبارات، والمسار بيروح
// للـ store بس.
//
// قواعد ثابتة:
//   • Financial Status لا يتغيّر أبدًا من الويب هوك — الفلوس مش شغل بوسطة.
//   • حالة التجهيز تتحرك للأمام فقط، وما بتترجعش لورا:
//     delivered/returned/cancelled ما بيغطوش على بعض، وما بيغطوش على
//     تغيير يدوي أحدث منهم.
//   • كل حدث بيتخزن (bostaState + وقته) حتى لو ما غيّرش حالة التجهيز.

import { normalizeFulfillment } from "@/lib/fulfillmentStatus";

// عناوين بوسطة الخارجة — المصدر: docs.bosta.co/docs/how-to/whitelisting
export const BOSTA_WEBHOOK_IPS = ["34.89.199.241", "35.246.223.19"];

// أسماء الحالات زي ما هي في توثيق بوسطة (Get Shipment Status via Webhook).
export const BOSTA_STATE_NAMES = {
  10: "Pickup requested",
  11: "Waiting for route",
  20: "Route Assigned",
  21: "Picked up from business",
  22: "Picking up from consignee",
  23: "Picked up from consignee",
  24: "Received at warehouse",
  25: "Fulfilled",
  30: "In transit between Hubs",
  40: "Picking up",
  41: "Picked up",
  45: "Delivered",
  46: "Returned to business",
  47: "Exception",
  48: "Terminated",
  49: "Canceled",
  60: "Returned to stock",
  100: "Lost",
  101: "Damaged",
  102: "Investigation",
  103: "Awaiting your action",
  104: "Archived",
  105: "On hold",
};

// اللي بيتعرض في الأدمن بالعربي. الباقي بيتعرض باسمه الإنجليزي.
export const BOSTA_STATE_LABELS_AR = {
  45: "تم التسليم",
  46: "مرتجع",
  47: "استثناء في التوصيل",
  48: "ملغي",
  49: "ملغي",
  60: "رجع للمخزن",
  100: "مفقود",
  101: "تالف",
  102: "تحت المراجعة",
  103: "محتاج تصرف منك",
};

export function bostaStateLabel(state, name) {
  return BOSTA_STATE_LABELS_AR[state] || name || (state ? `حالة ${state}` : "");
}

// الحالة اللي الويب هوك مسموح له يكتبها في "Fulfillment Status".
// أي حالة تانية بتتخزن بس، وما بتلمسش حالة الطلب.
export function fulfillmentForBostaState(state) {
  if (state === 45) return "delivered";
  if (state === 46) return "returned";
  if (state === 48 || state === 49) return "cancelled";
  return null;
}

// الانتقالات المسموحة. الحالات النهائية (delivered/returned/cancelled)
// ما بتتبدلش بحالة نهائية تانية تلقائيًا: طلب اتسلم ووصلت شحنة مرتجعة
// قرار بشري، مش ويب هوك.
const OPEN_STATES = new Set(["unfulfilled", "prepared", "shipped"]);

export function canApplyFulfillment(currentRaw, target) {
  const current = normalizeFulfillment(currentRaw) || "unfulfilled";
  if (!target || current === target) return false;
  return OPEN_STATES.has(current);
}

// مقارنة ثابتة الوقت للسر — مفيش خروج مبكر عند أول حرف مختلف.
export function safeEqual(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  if (!left.length || !right.length) return false;
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

// تطبيع الـ payload. بوسطة بتبعت trackingNumber و state و timeStamp
// كأرقام، وأحيانًا كسلاسل — بنوحّدهم. بيرجع null لو الحدث مش مفهوم.
export function normalizeBostaEvent(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;

  const trackingNumber = String(body.trackingNumber ?? "").trim();
  const deliveryId = String(body._id ?? "").trim();
  const state = Number(body.state);
  const timeStamp = Number(body.timeStamp);

  if (!trackingNumber && !deliveryId) return null;
  if (!Number.isInteger(state) || state <= 0) return null;
  if (!Number.isFinite(timeStamp) || timeStamp <= 0) return null;

  const cod = Number(body.cod);
  const exceptionCode = Number(body.exceptionCode);

  return {
    trackingNumber,
    deliveryId,
    state,
    timeStamp,
    type: typeof body.type === "string" ? body.type.trim() : "",
    businessReference: String(body.businessReference ?? "").trim(),
    cod: Number.isFinite(cod) ? cod : null,
    exceptionCode: Number.isFinite(exceptionCode) ? exceptionCode : null,
    exceptionReason:
      typeof body.exceptionReason === "string" ? body.exceptionReason.trim() : "",
    numberOfAttempts: Number.isFinite(Number(body.numberOfAttempts))
      ? Number(body.numberOfAttempts)
      : null,
    isConfirmedDelivery:
      typeof body.isConfirmedDelivery === "boolean" ? body.isConfirmedDelivery : null,
  };
}

export function eventKey(event) {
  return `${event.trackingNumber || event.deliveryId}:${event.state}:${event.timeStamp}`;
}

// قرار المعالجة لحدث على طلب موجود. بيرجع:
//   { kind: "duplicate" | "stale" | "apply", data, fulfillment }
// data هي الحقول اللي هتتكتب (دايمًا حالة بوسطة ووقتها).
export function planBostaEvent(order, event) {
  const key = eventKey(event);
  if (String(order?.bostaStateEventKey || "") === key) {
    return { kind: "duplicate", data: null, fulfillment: null };
  }
  const storedAt = Number(order?.bostaStateUpdatedAt);
  if (Number.isFinite(storedAt) && storedAt > 0 && event.timeStamp <= storedAt) {
    // حدث أقدم (أو نفس اللحظة) — مش بنرجع الحالة لورا.
    return { kind: "stale", data: null, fulfillment: null };
  }

  const target = fulfillmentForBostaState(event.state);
  const manuallyChangedAt = Number(order?.fulfillmentUpdatedAtMs);
  const manualIsNewer = Number.isFinite(manuallyChangedAt) && manuallyChangedAt > event.timeStamp;
  const applyFulfillment =
    Boolean(target) && !manualIsNewer && canApplyFulfillment(order?.["Fulfillment Status"], target);

  const name = BOSTA_STATE_NAMES[event.state] || "";
  const data = {
    bostaState: event.state,
    bostaStateName: name,
    bostaStateLabel: bostaStateLabel(event.state, name),
    bostaStateUpdatedAt: event.timeStamp,
    bostaStateEventKey: key,
    bostaType: event.type || null,
    bostaExceptionReason: event.exceptionReason || null,
    bostaExceptionCode: event.exceptionCode,
    bostaCollectedCod: event.cod,
    bostaNumberOfAttempts: event.numberOfAttempts,
  };
  if (applyFulfillment) {
    data["Fulfillment Status"] = target;
    data.fulfillmentUpdatedAtMs = event.timeStamp;
  }

  return {
    kind: "apply",
    data,
    fulfillment: applyFulfillment ? target : null,
    storedOnly: Boolean(target) && !applyFulfillment,
  };
}
