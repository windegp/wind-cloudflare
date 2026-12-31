// ============================================
// 🧾 إنشاء الطلب عند إثبات الدفع — مرة واحدة لكل محاولة
// ============================================
//
// مسار البطاقة لا ينشئ طلبًا عند الإرسال: ينشئ محاولة (WindCheckoutAttempts)
// ومسودة سلة متروكة فقط. الطلب يُنشأ عند إثبات الدفع، وأول من يعلم قد يكون
// الويب هوك أو الرجوع الموقَّع. الدالة هنا هي نقطة الإنشاء الوحيدة، ومفتاحها
// معرّف المحاولة نفسه (WIND-D-…) وليس معرّف العملية:
//
//   1. مستند المحاولة هو قفل الـ CAS: يُقرأ بحالته ونسخته، ويُكتب بحالة paid
//      مع نسخته. أي كاتب ثانٍ يخسر ويقرأ فيجد paid فلا ينشئ شيئًا.
//   2. مستند الطلب يُكتب بـ create: true، فوجود طلب سابق (من الكاتب الآخر أو
//      من محاولة سابقة) يمنع الكتابة بدل الكتابة فوقه.
//   3. رقم الطلب يُصرف من مُخصِّص واحد فقط: allocateOrderNumber في
//      orderNumberAllocation.js، وهو نفسه المستخدم في الطلب اليدوي. وهو
//      idempotent: لو الطلب يحمل رقمًا صالحًا يرجعه بلا كتابة.
//   4. مهام العدّادات والإيميلات والإشعار تُكتب في نفس commit إنشاء الطلب،
//      فلا تعمل قبل أن يوجد طلب مدفوع.
//
// دفع مدفوع لا يضيع: لو فشل أي جزء، تبقى المحاولة والطلب كما هما، ويُعاد
// النداء من الويب هوك أو من مُشغّل الاسترداد. الطلب المدفوع بلا رقم يبقى
// مدفوعًا ويُرقَّم في النداء التالي.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { CHECKOUT_ATTEMPTS, CHECKOUT_OUTBOX } from "@/lib/durableCheckout";
import { allocateOrderNumber } from "@/lib/orderNumberAllocation";
import { validDisplayNumber } from "@/lib/orderDisplayNumber";
import { markAbandonedDraftConvertedQuietly } from "@/lib/cartRecoveryStore";
import { buildNewOrderLinkWrites } from "@/lib/orderLinks";

// meta_purchase آخر المهام: Purchase من السيرفر بنفس event_id اللي المتصفح
// بيبعته، فميتا تدمج النسختين بدل ما تحسبها مرتين.
export const CONFIRMATION_JOBS = ["customer_counters", "admin_email", "customer_email", "admin_push", "meta_purchase"];

/** إسقاط الطلب (Orders) لمحاولة بطاقة صارت مدفوعة — نفس حقول إسقاط COD. */
export function buildPaidOrderProjection({ orderId, canonical, transactionId, now = () => new Date() }) {
  const customer = canonical.customer || {};
  const financials = canonical.financials || {};
  return {
    Name: orderId,
    Email: customer.email || "",
    Phone: customer.phone || "",
    "Alternate Phone": customer.altPhone || "",
    "Billing Name": `${customer.firstName || ""} ${customer.lastName || ""}`.trim(),
    "Shipping Address1": `${customer.address || ""}${customer.landmark ? ` - ${customer.landmark}` : ""}`,
    "Shipping City": customer.city || "",
    "Shipping Province": customer.governorate || "",
    "Shipping Phone": customer.phone || "",
    "Shipping Zip": customer.postalCode || "",
    Subtotal: financials.subtotal,
    Shipping: financials.shipping,
    Total: financials.total,
    Currency: financials.currency || "EGP",
    "Financial Status": "paid",
    "Payment Method": "card",
    "Payment Reference": transactionId || "",
    "Created at": getCairoTimestamp(),
    data_source: "WIND_Web",
    "Server Checkout Version": 1,
    "Discount Amount": financials.discount,
    "Discount Type": financials.discountSource,
    "Discount Label": (financials.discountLines || []).map((line) => line.label).join(" + "),
    "Discount Breakdown": financials.discountLines || [],
    "Free Shipping Applied": financials.shipping === 0,
    lineItems: financials.lineItems || [],
    // نفس علامة COD: الطلب التجريبي يفضل متعلَّم في الإسقاط كمان، فأي قارئ
    // (ومنهم Purchase) يشوفها من المستند.
    ...(canonical.isTest === true ? { isTest: true } : {}),
    ...(canonical.bostaArea || {}),
  };
}

const jobWrites = (orderId, timestamp) => CONFIRMATION_JOBS.map((type) => ({
  collection: CHECKOUT_OUTBOX,
  id: `${orderId}.${type}`,
  create: true,
  data: { schemaVersion: 1, orderId, type, state: "pending", attempts: 0, createdAt: timestamp, nextAttemptAt: timestamp },
}));

/**
 * يضمن وجود طلب مدفوع لهذه المحاولة، مرة واحدة، ويعيد رقمه.
 * { ok: true, orderNumber, replay } أو { ok: false, reason }.
 * reasons: CANONICAL_ORDER_MISSING | PAYMENT_METHOD_MISMATCH | ORDER_NOT_PAYABLE |
 *          SECOND_SUCCESSFUL_TRANSACTION | ORDER_CREATION_CONTENTION
 * ولو فشل إصدار الرقم فقط: { ok: true, orderNumber: null, numberError }.
 */
export async function ensurePaidOrder({ orderId, transactionId, store = serverOrderStore, now = () => new Date() } = {}) {
  if (typeof orderId !== "string" || !/^WIND-[A-Za-z0-9-]{8,100}$/.test(orderId)) {
    return { ok: false, reason: "INVALID_ORDER_ID" };
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    const canonical = await store.get(CHECKOUT_ATTEMPTS, orderId);
    if (!canonical?.data) return { ok: false, reason: "CANONICAL_ORDER_MISSING" };
    const data = canonical.data;
    if (data.paymentMethod !== "card") return { ok: false, reason: "PAYMENT_METHOD_MISMATCH" };
    const status = String(data.status || "");
    if (status !== "pending_payment" && status !== "paid") return { ok: false, reason: "ORDER_NOT_PAYABLE" };
    if (status === "paid" && transactionId && data.paymentReference && data.paymentReference !== transactionId) {
      return { ok: false, reason: "SECOND_SUCCESSFUL_TRANSACTION" };
    }

    const timestamp = now().toISOString();
    let projection = await store.get("Orders", orderId);
    const projectionPaid = String(projection?.data?.["Financial Status"] || "").toLowerCase() === "paid";

    if (!projection) {
      // العميل المسجَّل: ربط الطلب بحسابه في نفس commit إنشائه، مثل مسار COD.
      const link = data.accountPhone
        ? await buildNewOrderLinkWrites({
            orderId, accountPhone: data.accountPhone, customerId: data.accountPhone,
            orderCreatedAt: timestamp, now,
          })
        : null;
      // الإنشاء نفسه هو القفل: create: true يخسر أمام أي كاتب آخر.
      const writes = [
        { collection: "Orders", id: orderId, create: true, data: { ...buildPaidOrderProjection({ orderId, canonical: data, transactionId, now }),
          ...(data.accountGoogleSub ? { accountGoogleSub: data.accountGoogleSub } : {}) } },
        { collection: CHECKOUT_ATTEMPTS, id: orderId, version: canonical.version, merge: true,
          data: { status: "paid", paymentReference: transactionId || "", paidAt: timestamp } },
        ...jobWrites(orderId, timestamp),
        ...(link?.writes || []),
      ];
      try {
        await store.commit(writes);
      } catch (error) {
        const recovered = await store.get(CHECKOUT_ATTEMPTS, orderId);
        if (recovered?.data?.status === "paid" && (!transactionId || !recovered.data.paymentReference || recovered.data.paymentReference === transactionId)) {
          continue; // الكاتب الآخر أنهى الإنشاء: نكمل من أعلى ونرقّم
        }
        if (error?.code === "ORDER_WRITE_CONFLICT") continue;
        throw error;
      }
    } else if (!projectionPaid || status !== "paid") {
      // طلب موجود (أو محاولة لم تُعلَّم مدفوعة بعد): نُكمل الحالة والمهام.
      const writes = [
        { collection: "Orders", id: orderId, version: projection.version, merge: true,
          data: { "Financial Status": "paid", "Payment Method": "card", "Payment Reference": transactionId || "" } },
        { collection: CHECKOUT_ATTEMPTS, id: orderId, version: canonical.version, merge: true,
          data: { status: "paid", paymentReference: transactionId || "", paidAt: timestamp } },
        ...jobWrites(orderId, timestamp),
      ];
      try {
        await store.commit(writes);
      } catch (error) {
        const recovered = await store.get(CHECKOUT_ATTEMPTS, orderId);
        if (recovered?.data?.status === "paid" && (!transactionId || !recovered.data.paymentReference || recovered.data.paymentReference === transactionId)) {
          continue;
        }
        if (error?.code === "ORDER_WRITE_CONFLICT") continue;
        throw error;
      }
    }

    projection = await store.get("Orders", orderId);
    let orderNumber = validDisplayNumber(projection?.data?.["Order Number"]) ? projection.data["Order Number"] : null;
    let numberError = null;
    if (!orderNumber) {
      try {
        const allocated = await allocateOrderNumber(orderId, { store, now });
        orderNumber = allocated.orderNumber ?? null;
      } catch (error) {
        numberError = error?.code || "ORDER_NUMBER_FAILED";
      }
    }

    // نسخة الرقم على المحاولة تُستخدم في /api/checkout-status لعرضه للعميل.
    // الطلب هو المصدر (الرقم مكتوب عليه)؛ هذه النسخة تحسين عرض، وفشلها لا يضر.
    if (orderNumber && !validDisplayNumber(data.orderNumber)) {
      try {
        const fresh = await store.get(CHECKOUT_ATTEMPTS, orderId);
        if (fresh) {
          await store.commit([{ collection: CHECKOUT_ATTEMPTS, id: orderId, version: fresh.version, merge: true, data: { orderNumber } }]);
        }
      } catch (_) { /* الرقم موجود على الطلب، والعرض يُقرأ منه لاحقًا */ }
    }

    // تعليم مسودة السلة `converted` بعد أن صار الطلب موجودًا ومدفوعًا.
    await markAbandonedDraftConvertedQuietly({ orderId, store });

    return { ok: true, orderNumber, replay: status === "paid", ...(numberError ? { numberError } : {}) };
  }

  return { ok: false, reason: "ORDER_CREATION_CONTENTION" };
}
