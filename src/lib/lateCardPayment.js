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
import { ADMIN_EMAIL, EMAIL_FROM, SITE_DOMAIN, SITE_NAME } from "@/lib/constants";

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
  applied: { title: "دفعة كارت متأخرة على طلب دفع عند الاستلام",
    action: "سُجّلت الدفعة على الطلب وحالته المالية صارت مدفوعة. تأكد أن المندوب لا يحصّل المبلغ مرة أخرى." },
  amount_mismatch: { title: "دفعة تحتاج مراجعة أو استرداد",
    action: "المبلغ أو العملة لا يطابق الطلب. راجع العملية في كاشير ثم استرد الفرق أو المبلغ كاملًا." },
  transaction_missing: { title: "دفعة بلا مرجع عملية — راجع كاشير",
    action: "وصلت دفعة بلا مرجع عملية، فلا يمكن ضمان عدم تكرارها. راجعها في كاشير يدويًا." },
  shipped: { title: "دفعة على طلب جُهّز أو شُحن — أوقف التحصيل أو اردد",
    action: "الطلب جُهّز أو شُحن بمبلغ التحصيل. أوقف التحصيل عند المندوب أو اردد المبلغ للعميل." },
  closed: { title: "دفعة على طلب ملغي — اردد المبلغ",
    action: "الطلب ملغي أو مسترد. اردد الدفعة للعميل." },
  second_charge: { title: "دفعة ثانية على طلب مدفوع — راجع واسترد",
    action: "الطلب مدفوع بعملية أخرى. راجع العمليتين في كاشير واسترد الزائدة." },
  order_missing: { title: "دفعة على طلب غير موجود — اردد المبلغ",
    action: "لا يوجد طلب بهذا الرقم في المتجر. راجع العملية في كاشير واردد المبلغ." },
};

/**
 * إيميل الأدمن عبر نفس قناة البريد المستخدمة في مهام الطلب (Resend).
 * بلا أي بيانات عميل: رقم الطلب والمبلغ والعملة ومرجع العملية فقط.
 * بلا مفتاح بريد = لا إرسال وبلا فشل.
 */
export async function notifyAdminEmail({ orderId, orderNumber, amount, currency, transactionId, outcome }) {
  const template = NOTIFICATIONS[outcome];
  if (!template) return { skipped: "unknown_outcome" };
  const key = process.env.RESEND_API_KEY;
  if (!key) return { skipped: "email_not_configured" };
  const label = orderNumber ? `#${orderNumber}` : orderId;
  const total = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const amountText = `${total} ${String(currency || "EGP").toUpperCase()}`;
  const link = `https://${SITE_DOMAIN}/admin/orders/${encodeURIComponent(orderId)}`;
  const html = `<div dir="rtl" style="font-family:system-ui,'Segoe UI',Tahoma,sans-serif;line-height:1.9;color:#1A1A1A">
  <h2 style="margin:0 0 8px">${template.title}</h2>
  <p style="margin:0 0 12px">${template.action}</p>
  <table style="border-collapse:collapse;font-size:14px">
    <tr><td style="padding:4px 12px 4px 0;color:#6B625B">الطلب</td><td style="padding:4px 0"><b>${label}</b></td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#6B625B">المبلغ</td><td style="padding:4px 0"><b>${amountText}</b></td></tr>
    ${transactionId ? `<tr><td style="padding:4px 12px 4px 0;color:#6B625B">مرجع العملية</td><td style="padding:4px 0;font-family:monospace">${transactionId}</td></tr>` : ""}
  </table>
  <p style="margin:16px 0 0"><a href="${link}" style="color:#1D4ED8">فتح الطلب في لوحة الإدارة</a></p>
</div>`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json",
      "Idempotency-Key": `late-payment-${orderId}-${transactionId || "no-tx"}-${outcome}` },
    body: JSON.stringify({ from: EMAIL_FROM, to: ADMIN_EMAIL,
      subject: `${template.title} — ${SITE_NAME} ${label}`, html }),
  });
  if (!response.ok) throw Object.assign(new Error("email_rejected"), { code: "EMAIL_PROVIDER_REJECTED" });
  return { sent: true };
}

/** إشعار الأدمن: FCM + إيميل، وكل قناة معزولة عن الأخرى. */
async function notifyAdmin(payload) {
  const template = NOTIFICATIONS[payload.outcome];
  if (!template) return;
  const label = payload.orderNumber ? `#${payload.orderNumber}` : payload.orderId;
  const total = Number.isFinite(Number(payload.amount)) ? Number(payload.amount) : 0;
  // الإشعار الفوري قد يفوت، والإيميل يبقى أثرًا. فشل أحدهما لا يمنع الآخر.
  try {
    await sendNewOrderNotification({
      title: template.title,
      body: `${label} • ${total} ${String(payload.currency || "EGP").toUpperCase()}`,
      orderId: payload.orderId,
      strict: false,
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "late_card_payment_push_failed", code: error?.code || "UNEXPECTED" }));
  }
  try {
    await notifyAdminEmail(payload);
  } catch (error) {
    console.error(JSON.stringify({ event: "late_card_payment_email_failed", code: error?.code || "UNEXPECTED" }));
  }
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
