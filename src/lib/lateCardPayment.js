// ============================================
// 💳 دفعة كارت وصلت متأخرة على طلب COD — شبكة أمان
// ============================================
//
// السيناريو: عميل بدأ محاولة بطاقة ثم أغلق البوابة واختار الدفع عند الاستلام،
// فاستُبدلت المحاولة (durableCheckout). لو نجح الخصم الأول متأخرًا، يصل الويب
// هوك أو الرجوع الموقّع ورقم الطلب صار COD — كان يُسجَّل review بلا أن يراه
// أحد، فيحصّل المندوب المبلغ مرة ثانية.
//
// القواعد هنا:
//   • كل دفعة تُعالج مرة واحدة: مرجع العملية يُخزَّن على الطلب، وإعادة الإرسال
//     من كاشير تُقرأ كتكرار فلا كتابة ولا إشعار.
//   • الكتابة بشرط النسخة (CAS)، فويب هوك يصل أثناء تحويل لا يكتب فوق غيره.
//   • لا عدّادات ولا ملف عميل هنا: الطلب أُنشئ مرة واحدة عند COD، وهذه الدفعة
//     تغيّر حالته المالية فقط، فلا يُحسب مرتين.
//   • الإشعار فشله لا يُفشل تسجيل الدفعة.
//   • لا بيانات عميل في الإشعار ولا في اللوج: رقم الطلب والمبلغ والعملة فقط.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { sendNewOrderNotification } from "@/lib/fcmAdmin";

/** الدفعة سُجّلت على الطلب (حالة مالية). */
export const LATE_PAYMENT = "Late Payment";
/** الدفعة تحتاج مراجعة أو استردادًا — تُعرض في صفحة الطلب. */
export const PAYMENT_REVIEW = "Payment Review";

const ORDER_ID = /^WIND-[A-Za-z0-9-]{8,100}$/;
// "prepared": البوليصة قد تكون صدرت بمبلغ التحصيل، فتغيير الحالة وحده لا يوقفه.
const SHIPPED_STATES = new Set(["prepared", "shipped", "fulfilled", "delivered", "out_for_delivery", "in_transit", "returned_to_sender"]);
const CLOSED_STATES = new Set(["cancelled", "canceled", "refunded", "voided", "returned"]);
const MONEY_EPSILON = 0.01;

const numeric = (value) => (Number.isFinite(Number(value)) ? Number(value) : NaN);
const lower = (value) => String(value ?? "").trim().toLowerCase();

/**
 * قرار الدفعة بلا أي كتابة — قابل للاختبار وحده.
 * outcomes: applied | duplicate | amount_mismatch | transaction_missing |
 *           shipped | closed | second_charge | order_missing | invalid_order
 */
export function decideLatePayment({ order, transactionId, amount, currency }) {
  const reference = String(transactionId || "").trim();
  if (!order) return { outcome: "order_missing", reason: "order_deleted" };

  const late = order[LATE_PAYMENT];
  const storedReference = String(order["Payment Reference"] || "").trim();
  if ((late && typeof late === "object" && String(late.transactionId || "").trim() === reference) ||
      (storedReference && storedReference === reference)) {
    return { outcome: "duplicate" };
  }
  if (!reference) return { outcome: "transaction_missing", reason: "transaction_reference_missing" };

  const financial = lower(order["Financial Status"]);
  const fulfillment = lower(order["Fulfillment Status"] || order["Shipping Status"]);
  if (CLOSED_STATES.has(financial) || CLOSED_STATES.has(fulfillment)) {
    return { outcome: "closed", reason: "order_closed" };
  }
  if (SHIPPED_STATES.has(fulfillment)) return { outcome: "shipped", reason: "order_shipped" };

  // طلب مدفوع بكارت بمرجع آخر: دفعة ثانية على نفس الطلب.
  if (financial === "paid" && lower(order["Payment Method"]) === "card" && storedReference) {
    return { outcome: "second_charge", reason: "second_successful_transaction" };
  }

  const expected = numeric(order.Total);
  const received = numeric(amount);
  const orderCurrency = String(order.Currency || "EGP").toUpperCase();
  const paidCurrency = String(currency || "").toUpperCase();
  if (!Number.isFinite(expected) || !Number.isFinite(received) ||
      Math.abs(expected - received) > MONEY_EPSILON || paidCurrency !== orderCurrency) {
    return { outcome: "amount_mismatch", reason: "amount_or_currency_mismatch" };
  }
  return { outcome: "applied" };
}

const NOTIFICATIONS = {
  applied: { title: "دفعة كارت متأخرة على طلب دفع عند الاستلام", urgent: false },
  amount_mismatch: { title: "دفعة تحتاج مراجعة أو استرداد", urgent: true },
  transaction_missing: { title: "دفعة بلا مرجع عملية — راجع كاشير", urgent: true },
  shipped: { title: "دفعة على طلب جُهّز أو شُحن — أوقف التحصيل أو اردد", urgent: true },
  closed: { title: "دفعة على طلب ملغي — اردد المبلغ", urgent: true },
  second_charge: { title: "دفعة ثانية على طلب مدفوع — راجع واسترد", urgent: true },
  order_missing: { title: "دفعة على طلب غير موجود — اردد المبلغ", urgent: true },
};

/** إشعار الأدمن عبر القناة الموجودة (FCM). أي فشل يُسجَّل كرمز فقط. */
async function notifyAdmin({ orderId, orderNumber, amount, currency, outcome }) {
  const template = NOTIFICATIONS[outcome];
  if (!template) return;
  const label = orderNumber ? `#${orderNumber}` : orderId;
  const total = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  await sendNewOrderNotification({
    title: template.title,
    body: `${label} • ${total} ${String(currency || "EGP").toUpperCase()}`,
    orderId,
    strict: false,
  });
}

/**
 * يعالج دفعة كارت ناجحة على طلب صار COD (أو على محاولة استُبدلت).
 * يعيد نتيجة القرار، ولا يرمي إلا عند فشل تخزين غير قابل لإعادة المحاولة.
 */
export async function applyLateCardPayment({
  orderId, transactionId, amount, currency,
  store = serverOrderStore, notify = notifyAdmin, now = () => new Date(),
} = {}) {
  if (!ORDER_ID.test(String(orderId || ""))) return { outcome: "invalid_order" };

  for (let attempt = 0; attempt < 4; attempt++) {
    const doc = await store.get("Orders", orderId);
    const verdict = decideLatePayment({ order: doc?.data, transactionId, amount, currency });
    if (verdict.outcome === "duplicate") return verdict;

    const stamp = {
      transactionId: String(transactionId || "").trim(),
      amount: numeric(amount),
      currency: String(currency || "").toUpperCase(),
      at: now().toISOString(),
    };
    const orderNumber = doc?.data?.["Order Number"];

    if (verdict.outcome === "order_missing") {
      await safeNotify(notify, { orderId, orderNumber, ...stamp, outcome: verdict.outcome });
      return verdict;
    }

    // المطابق: تُطبَّق الحالة المالية. الباقي: تُسجَّل الدفعة وعلامة مراجعة فقط.
    const data = verdict.outcome === "applied"
      ? { "Financial Status": "paid", "Payment Method": "card", "Payment Reference": stamp.transactionId,
          [LATE_PAYMENT]: { ...stamp, applied: true } }
      : { [LATE_PAYMENT]: { ...stamp, applied: false },
          [PAYMENT_REVIEW]: { ...stamp, reason: verdict.reason } };

    try {
      await store.commit([{ collection: "Orders", id: orderId, version: doc.version, merge: true, data }]);
    } catch (error) {
      // ويب هوك أو رجوع ثانٍ وصل أثناء التحويل: نعيد القراءة ونقرر من جديد.
      if (error?.code === "ORDER_WRITE_CONFLICT") continue;
      throw error;
    }
    await safeNotify(notify, { orderId, orderNumber, ...stamp, outcome: verdict.outcome });
    return verdict;
  }
  // تصادم متكرر: لا كتابة، والحالة تبقى في مستند الإيصال للمُشغّل.
  return { outcome: "contention" };
}

async function safeNotify(notify, payload) {
  try {
    await notify(payload);
  } catch (error) {
    console.error(JSON.stringify({ event: "late_card_payment_notify_failed", code: error?.code || "UNEXPECTED" }));
  }
}
