import { durablePaymentWebhook } from "@/lib/durablePaymentWebhook";
import { NextResponse } from 'next/server';
import { claimLegacyPaidOrder, applyLegacyPaidCustomer } from '@/lib/legacyPaidOrderWrites';
import { verifyWebhookSignature } from '@/lib/kashier';
import { verifyCheckoutQuote } from '@/lib/checkoutQuoteToken';
import { successResponse, errorResponse, unauthorizedError } from '@/lib/apiResponse';
import { serverOrderStore } from "@/lib/serverOrderStore";
import { sendNewOrderNotification } from '@/lib/fcmAdmin';
import { sendLegacyCardPaidEmails } from '@/lib/legacyCardPaidEmail';
import { runOrderOutboxInline } from "@/lib/checkoutInlineOutbox";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { dispatchInBackground } from "@/lib/whatsappSend";

// 🛡️ حماية الذاكرة المؤقتة (تمنع الهجمات المتكررة - DDoS & Replay Attacks)
const requestCounts = new Map();
const processedOrders = new Set();

// حقول لا يُقبل الويب هوك إلا إذا كان التوقيع يغطيها؛ غير الموقَّع منها يمكن تغييره.
// كلها ضمن signatureKeys في توثيق كاشير.
const REQUIRED_SIGNED_KEYS = ["merchantOrderId", "transactionId", "amount", "currency", "status", "transactionResponseCode"];

/**
 * بعد تطبيق الدفع: نفّذ مهام هذا الطلب في نفس الطلب عبر `waitUntil` — نفس
 * معالج COD ونفس ضمانات `processCheckoutJob` (حجز + شرط نسخة، فالمهمة المنتهية
 * تُتجاوز ولا تُرسل مرتين ولو تكرر الويب هوك).
 *
 * لا يرمي أبدًا: فشل مهمة يُسجّل ويبقى في مستندها بحالة `retry` ليلتقطه
 * المُشغّل، ولا يغيّر ردّ كاشير ولا يمسّ الدفع المطبَّق.
 */
async function runOrderJobsInline(orderId) {
  if (typeof orderId !== "string" || !orderId) return;
  try {
    await dispatchInBackground(runOrderOutboxInline({ orderId, handlers: checkoutDeliveryHandlers() }));
  } catch (error) {
    console.error(JSON.stringify({ event: "kashier_inline_outbox_failed", orderId, code: error?.code || "UNEXPECTED" }));
  }
}

export async function POST(request) {
    // Durable mode is opt-in. Once activated, keep this routing enabled while any
    // durable card order is outstanding, even if accepting new orders is paused.
    if (process.env.CHECKOUT_DURABLE_WEBHOOK_ENABLED === "true") {
      try {
        const body = await request.clone().json();
        const result = await durablePaymentWebhook(body, request.headers.get("x-kashier-signature"));
        if (result) {
          // الدفع طُبِّق: إيميل العميل وإشعار الأدمن والعدّادات تُنفَّذ الآن،
          // فلا تنتظر مُشغّلًا خارجيًا. أي حالة أخرى (review/awaiting_order/
          // invalid) لا تُنشئ مهام أصلًا فلا شيء يُنفَّذ.
          if (result.code === "applied") await runOrderJobsInline(body?.data?.merchantOrderId);
          // مدفوع لكن الطلب أو رقمه لم يكتمل: 503 حتى يعيد كاشير الإرسال.
          if (result.code === "order_failed") return NextResponse.json({ code: result.code }, { status: 503 });
          return NextResponse.json({ code: result.code }, { status: result.status });
        }
      } catch (_) {
        console.error(JSON.stringify({ event: "durable_webhook_failed", code: "PAYMENT_RECEIPT_UNRESOLVED" }));
        return NextResponse.json({ error: "PAYMENT_RECEIPT_UNRESOLVED" }, { status: 503 });
      }
    }
    // 🛡️ 1. الجدار الناري البسيط (Rate Limiting) - بحد أقصى 15 طلب في الدقيقة لكل IP
    const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
    const now = Date.now();
    
    if (requestCounts.has(ip)) {
        const { count, startTime } = requestCounts.get(ip);
        if (now - startTime < 60000) { // خلال دقيقة
            if (count > 15) return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
            requestCounts.set(ip, { count: count + 1, startTime });
        } else {
            requestCounts.set(ip, { count: 1, startTime: now });
        }
    } else {
        requestCounts.set(ip, { count: 1, startTime: now });
    }

    let failedOrderId = null;
    try {
        const body = await request.json();
        const { data, event } = body;
        const kashierSignature = request.headers.get('x-kashier-signature');
        const orderId = data?.merchantOrderId;
        failedOrderId = orderId || null;

        // 🛡️ 2. منع الهجوم المكرر (Replay Attack) لنفس الأوردر في نفس اللحظة
        if (orderId && processedOrders.has(orderId)) {
            return NextResponse.json({ success: true, message: "Order is already being processed" }, { status: 200 });
        }

        // التحقق من صحة التوقيع
        const coversRequired = Array.isArray(data?.signatureKeys) &&
            REQUIRED_SIGNED_KEYS.every((key) => data.signatureKeys.includes(key));
        const isValid = coversRequired && await verifyWebhookSignature(data, kashierSignature);

        if (!isValid) {
            console.error(JSON.stringify({ event: "kashier_webhook_rejected", reason: coversRequired ? "INVALID_SIGNATURE" : "REQUIRED_FIELDS_NOT_SIGNED", orderId: orderId || null, kashierEvent: event || null, status: data?.status || null }));
            const response = unauthorizedError('Invalid webhook signature');
            return NextResponse.json(response.body, { status: response.status });
        }

        // الدفعة الناجحة وحدها تحجز الأوردر: حدث فاشل أو معلّق لا يحجب نجاحًا يأتي بعده.
        // 🛡️ إضافة الأوردر لقائمة "قيد التنفيذ" لمدة 5 دقائق لمنع التكرار
        if (orderId && event === 'pay' && data.status === 'SUCCESS') {
            processedOrders.add(orderId);
            setTimeout(() => processedOrders.delete(orderId), 300000); 
        }

        if (!(event === 'pay' && data.status === 'SUCCESS')) {
            // Not a successful payment event: acknowledged without changes. Logged so it is visible.
            console.log(JSON.stringify({ event: "kashier_webhook_ignored", reason: "NOT_SUCCESSFUL_PAY_EVENT", orderId: orderId || null, kashierEvent: event || null, status: data?.status || null }));
        }

        // 🔥 معالجة نجاح الدفع
        if (event === 'pay' && data.status === 'SUCCESS') {
            console.log(`Payment Successful for Order: ${orderId}`);
            
            // Read via the service account; an unreadable/absent id is treated as "no order doc".
            const orderData = await serverOrderStore.getData("Orders", orderId);

            if (orderData) {

                // Kashier signature validity alone is not enough: the paid amount
                // and currency must also match the server-quoted order snapshot.
                const expectedAmount = Number(orderData.Total);
                const receivedAmount = Number(data.amount);
                const expectedCurrency = String(orderData.Currency || "EGP").toUpperCase();
                const receivedCurrency = String(data.currency || "EGP").toUpperCase();

                // New checkout records carry a signed quote token. Verify it here
                // so a client-edited Firestore Total cannot become the payment source.
                let signedQuote = null;
                if (orderData["Checkout Quote Token"]) {
                    try {
                        signedQuote = await verifyCheckoutQuote(
                            orderData["Checkout Quote Token"],
                            orderId
                        );
                    } catch (quoteError) {
                        console.error("[Kashier webhook] Checkout quote verification failed:", quoteError);
                    }
                }

                if (
                    (orderData["Checkout Quote Token"] && !signedQuote) ||
                    !Number.isFinite(expectedAmount) ||
                    !Number.isFinite(receivedAmount) ||
                    Math.abs(expectedAmount - receivedAmount) > 0.01 ||
                    receivedCurrency !== expectedCurrency ||
                    (signedQuote && Math.abs(Number(signedQuote.total) - expectedAmount) > 0.01)
                ) {
                    if (orderId) processedOrders.delete(orderId);
                    console.error("[Kashier webhook] Payment amount/currency mismatch; order remains unpaid.", {
                        orderId,
                        expectedAmount,
                        receivedAmount,
                        expectedCurrency,
                        receivedCurrency,
                    });
                    return NextResponse.json(
                        { success: true, ignored: true, reason: "PAYMENT_AMOUNT_MISMATCH" },
                        { status: 200 }
                    );
                }

                // التحديث بشرط النسخة: ويب هوك واحد فقط يفوز بتطبيق الدفع.
                if (await claimLegacyPaidOrder(orderId, data.transactionId)) {

                    // 🔥 1.5 إشعار صوتي للأدمن — نفس نقطة الإشعار المستخدمة في
                    // create-order/route.js لـ COD/InstaPay. هنا كانت الفيزا
                    // قبل كده من غير أي إشعار خالص (إيميل ولا صوت).
                    const billingName = (orderData['Billing Name'] || '').split(' ');
                    // A failed push must not stop the customer/counter updates below.
                    try {
                        await sendNewOrderNotification({
                            title: `طلب جديد من WIND`,
                            body: `${billingName[0] || 'عميل'} • فيزا • ${orderData.Total || 0} ${orderData.Currency || 'EGP'} • #${orderId}`,
                            orderId,
                        });
                    } catch (notifyError) {
                        console.error("[Kashier webhook] Admin notification failed:", notifyError);
                    }

                    // 2. ملف العميل والعدادات العامة (فشلها لا يلغي الدفع المطبَّق)
                    try {
                        await applyLegacyPaidCustomer(orderData);
                    } catch (writeError) {
                        console.error("[Kashier webhook] Customer/counter update failed:", writeError);
                    }
                } else {
                    console.log(`Order ${orderId} is already marked as paid. Skipping counters.`);
                }

                // A real payer can close the thank-you page before this webhook lands.
                // Send the paid confirmation here once; the shared send claim stops the
                // page from sending a second copy if it is still open.
                try {
                    await sendLegacyCardPaidEmails({ orderId, orderData, signedQuote });
                } catch (emailError) {
                    console.error("[Kashier webhook] Paid confirmation email failed:", emailError);
                }
            } else {
                // Signature was valid but no order doc has this merchantOrderId.
                if (orderId) processedOrders.delete(orderId);
                console.error(JSON.stringify({ event: "kashier_webhook_ignored", reason: "ORDER_NOT_FOUND", orderId: orderId || null }));
            }
        }

        return NextResponse.json({ success: true }, { status: 200 });
        
    } catch (error) {
        // Allow Kashier's retry to be processed instead of being dropped as "already processing".
        if (failedOrderId) processedOrders.delete(failedOrderId);
        console.error("Webhook Error:", error);
        const response = errorResponse('Webhook processing failed', 'WEBHOOK_ERROR', 500);
        return NextResponse.json(response.body, { status: response.status });
    }
}