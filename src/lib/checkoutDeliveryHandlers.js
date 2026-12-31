import { orderDisplayLabel } from "@/lib/orderDisplayNumber";
import { ADMIN_EMAIL, EMAIL_FROM, SITE_NAME } from "@/lib/constants";
import { buildCheckoutEmails, orderDateFromStored } from "@/lib/checkoutEmailTemplate";
import { ensureNextOrderCode, getOrderEmailExtras } from "@/lib/orderEmailExtras";
import { applyCheckoutCustomerEffects } from "@/lib/checkoutCustomerEffects";
import { displayOrderNumber, sendOrderConfirmationWhatsApp } from "@/lib/whatsappSend";
import { sendNewOrderNotification } from "@/lib/fcmAdmin";
import { sendSiteOrderPurchase } from "@/lib/metaPurchaseEvent";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";

async function sendEmail({ order, idempotencyKey, admin }) {
  if (!process.env.RESEND_API_KEY) throw new OrderStoreError("EMAIL_NOT_CONFIGURED");
  const label = orderDisplayLabel(order);
  const reference = label.startsWith("#") ? label : `#${label}`;
  const extras = admin ? {} : await getOrderEmailExtras({ orderId: order.orderId, customer: order.customer,
    items: order.financials.lineItems, isFirstOrder: order.financials.isFirstOrder === true });
  // وقت الطلب المحفوظ على الطلب نفسه (canonical createdAt أو «Created at»)
  // عشان إعادة الإرسال من مسار الاستشفاء تفضل بنفس نافذة التسليم.
  const orderDate = orderDateFromStored(order.createdAt ?? order["Created at"]) || undefined;
  const html = buildCheckoutEmails({ paymentMethod: order.paymentMethod, formData: order.customer,
    orderNumber: orderDisplayLabel(order).replace(/^#/, ""), signedQuote: order.financials, orderId: order.orderId, orderDate, ...extras });
  const response = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from: EMAIL_FROM, to: admin ? ADMIN_EMAIL : order.customer.email,
      subject: admin ? `طلب جديد من ${order.customer.firstName} ${reference}` : `تأكيد طلبك من ${SITE_NAME} — ${reference}`,
      html: admin ? html.adminHtml : html.customerHtml }),
  });
  if (!response.ok) throw new OrderStoreError("EMAIL_PROVIDER_REJECTED");
  const result = await response.json();
  if (typeof result.id !== "string" || !result.id) throw new OrderStoreError("EMAIL_ACCEPTANCE_UNVERIFIABLE");
  return { providerId: result.id };
}
export function checkoutDeliveryHandlers({ store = serverOrderStore } = {}) {
  return {
    // تأكيد الواتساب للطلبات المؤجّلة: نفس دالة المسار القديم ونفس القالب
    // ونفس حماية `claimWhatsappAutoConfirm`، فما تتبعتش مرتين لو المهمة
    // اتعادت. الرقم والإجمالي من مستند الطلب نفسه، مش من الإدخال.
    customer_whatsapp: async context => {
      const { order } = context;
      const doc = await store.get("Orders", order.orderId).catch(() => null);
      const data = doc?.data || {};
      return sendOrderConfirmationWhatsApp({
        orderId: order.orderId,
        orderNumber: displayOrderNumber(data),
        total: data.Total ?? order.financials?.total,
        phone: data.Phone || order.customer?.phone || "",
        isTest: data.isTest === true,
      });
    },
    customer_counters: async context => {
      const r = await applyCheckoutCustomerEffects(context, { store });
      // الكود هدية في إيميل التأكيد — فشل كتابته مايفشّلش عدادات العميل.
      try {
        await ensureNextOrderCode({ orderId: context.order.orderId, customer: context.order.customer, isFirstOrder: context.order.financials?.isFirstOrder === true, store });
      } catch (e) { console.error("[checkout] next-order code failed", e?.code || e?.message); }
      return r;
    },
    admin_email: context => sendEmail({ ...context, admin: true }),
    customer_email: context => sendEmail({ ...context, admin: false }),
    admin_push: async ({ order }) => {
      await sendNewOrderNotification({ title: "طلب جديد من WIND", body: `${order.customer.firstName} • ${order.paymentMethod} • ${order.financials.total} EGP • ${orderDisplayLabel(order).startsWith("#") ? orderDisplayLabel(order) : `#${orderDisplayLabel(order)}`}`,
        orderId: order.orderId, strict: true });
      return {};
    },
    // Purchase من السيرفر: نفس الـ event_id اللي المتصفح بيبعته
    // (`Purchase-<orderId>`)، فميتا تدمج النسختين. المستند المخزّن هو
    // المصدر الوحيد للقيمة والعملة والمحتوى، والطلب التجريبي ما بيدخلش ميتا.
    //
    // التخطي المسموح هو "test" وحده: ده قرار مقصود إن الحدث ما يتبعتش.
    // أي سبب تاني (توكن ميتا مش مضبوط، مستند غير صالح) بيرمي، فالمهمة تفضل
    // retry وتوصل review لو استمرت المشكلة — ما بتتحولش لـ done بصمت، والطلب
    // نفسه ما بيتأثرش أبدًا لأن الفشل محصور في المهمة.
    //
    // الضمان here is at-least-once: إعادة المحاولة ممكن تكرر الإرسال لو ميتا
    // قبلت الحدث وضاع تسجيل done. الـ event_id الثابت هو اللي بيمنع الاحتساب
    // المزدوج عند ميتا؛ مفيش exactly-once.
    meta_purchase: async ({ order }) => {
      const projection = await store.get("Orders", order.orderId).catch(() => null);
      const isTest = order?.isTest === true || projection?.data?.isTest === true;
      const result = await sendSiteOrderPurchase(order, { isTest });
      if (result?.skipped) {
        if (result.reason === "test") return {};
        throw new OrderStoreError("META_PURCHASE_SKIPPED_UNEXPECTEDLY");
      }
      if (!result?.sent) throw new OrderStoreError("META_PURCHASE_FAILED");
      return { providerId: String(result.fbtraceId || "") };
    },
  };
}
