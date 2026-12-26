import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyCheckoutQuote } from "@/lib/checkoutQuoteToken";
import { KASHIER_RETURN_FIELDS, verifyKashierReturnSignature } from "@/lib/kashierReturn";
import { ensurePaidOrder } from "@/lib/durablePaidOrder";
import { applyLateCardPayment } from "@/lib/lateCardPayment";
import { runOrderOutboxInline } from "@/lib/checkoutInlineOutbox";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { dispatchInBackground } from "@/lib/whatsappSend";

// يتحقق من رجوع كاشير الموقَّع ليسمح لصفحة الشكر بعرض «مدفوع» فورًا.
// للقراءة فقط: لا يكتب الطلب ولا حالة المحاولة ولا العدّادات ولا الإيميلات.
// الويب هوك يبقى الكاتب الوحيد لكل أثر جانبي.
// Kashier redirect signature: https://developers.kashier.io/docs/direct-api/hashing
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

function unverified(status = 200) {
  return NextResponse.json({ status: "unverified" }, { status, headers: HEADERS });
}

/** Only the documented return fields, and only string values. */
function pickReturnParams(value) {
  const source = value && typeof value === "object" ? value : {};
  const params = {};
  for (const field of KASHIER_RETURN_FIELDS) {
    if (typeof source[field] === "string") params[field] = source[field];
  }
  if (typeof source.signature === "string") params.signature = source.signature;
  return params;
}

export async function POST(request) {
  const limited = await enforceRateLimit(request, "CREATE_ORDER");
  if (limited) return limited;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return unverified(400);
  }

  const orderId = typeof body?.orderId === "string" ? body.orderId : "";
  const quoteToken = typeof body?.quoteToken === "string" ? body.quoteToken : "";
  const params = pickReturnParams(body?.returnParams);
  // بدون توقيع لا يوجد ما يُتحقق منه: هذا رجوع ناقص، لا دفع.
  if (!orderId || !quoteToken || !params.signature) return unverified();

  // التوكن الموقَّع هو اعتماد العميل على محاولته؛ بدونه لا نقرأ أي محاولة.
  let quote = null;
  try {
    quote = await verifyCheckoutQuote(quoteToken, orderId, { allowExpired: true });
  } catch (_) {
    quote = null;
  }
  if (!quote) return unverified(401);

  let attempt;
  try {
    attempt = await serverOrderStore.get(CHECKOUT_ATTEMPTS, orderId);
  } catch (_) {
    return unverified(503);
  }
  if (!attempt?.data) return unverified();

  const stored = attempt.data;
  // نفس ربط التوكن بالمحاولة المستخدم في /api/checkout-status.
  if (quote.customerIdentity?.email !== stored.customer?.email ||
      String(quote.customerIdentity?.phone || "").replace(/\D/g, "") !== String(stored.customer?.phone || "").replace(/\D/g, "") ||
      Number(quote.total) !== Number(stored.financials?.total)) {
    return unverified(401);
  }

  // محاولة بطاقة، أو محاولة استُبدلت بطلب COD: رجوع موقّع ناجح على الثانية
  // دفعة كارت متأخرة، تُعالج بعد التحقق من التوقيع والمبلغ.
  const cardAttempt = stored.paymentMethod === "card";
  // محاولة COD حالتها "confirmed": قيد الحالة يخص البطاقة وحدها.
  if (cardAttempt && !["pending_payment", "paid"].includes(stored.status)) return unverified();

  // رجوع يخصّ طلبًا آخر لا يُصدَّق لهذا الطلب.
  if (params.merchantOrderId !== orderId) return unverified();

  // التوقيع أولًا: لا نصف رجوعًا بأنه «فاشل» إلا إذا كان موقَّعًا فعلًا.
  const signatureValid = await verifyKashierReturnSignature(params, process.env.KASHIER_API_KEY);
  if (!signatureValid) {
    console.error(JSON.stringify({ event: "kashier_return_rejected", reason: "INVALID_SIGNATURE", orderId }));
    return unverified();
  }

  // رجوع موقَّع يقول إن الدفع لم يكتمل: نُبلّغ الصفحة صراحةً بالحالة الفاشلة
  // بدل «unverified»، فترسم حالة فشل ولا ترسم أي تأكيد. لا كتابة هنا.
  if (String(params.paymentStatus || "").toUpperCase() !== "SUCCESS") {
    return NextResponse.json({ status: "failed" }, { headers: HEADERS });
  }

  const transactionId = params.transactionId && params.transactionId !== "null" ? params.transactionId : "";
  const expectedAmount = Number(stored.financials?.total);
  const expectedCurrency = String(stored.financials?.currency || "EGP").toUpperCase();
  const receivedAmount = Number(params.amount);
  const receivedCurrency = String(params.currency || "").toUpperCase();
  if (!Number.isFinite(expectedAmount) || !Number.isFinite(receivedAmount) ||
      Math.abs(expectedAmount - receivedAmount) > 0.01 ||
      receivedCurrency !== expectedCurrency) {
    // مبلغ مختلف على محاولة استُبدلت بـCOD: تُسجَّل الدفعة وعلامة المراجعة
    // والإشعار، ولا تتغيّر الحالة المالية.
    if (!cardAttempt) {
      const late = await applyLateCardPayment({ orderId, transactionId, amount: receivedAmount, currency: receivedCurrency });
      console.error(JSON.stringify({ event: "kashier_return_late_payment", outcome: late.outcome, orderId }));
    }
    console.error(JSON.stringify({ event: "kashier_return_rejected", reason: "AMOUNT_OR_CURRENCY_MISMATCH", orderId }));
    return unverified();
  }

  // الرجوع الموقَّع قد يكون أول من يعلم بالدفع، فينشئ الطلب بنفس النقطة
  // الوحيدة التي يستخدمها الويب هوك (مفتاحها معرّف المحاولة مع CAS على المحاولة
  // وعلى مستند الطلب)، فلا يتكرر الطلب ولا يُصرف رقمان. لو لم يجهز الآن،
  // نرجّع pending فتكمل الصفحة استطلاعها والويب هوك/الاسترداد يُنهي الإنشاء.
  if (!cardAttempt) {
    // طلب صار COD بعد محاولة بطاقة: لا إنشاء طلب ولا عدّادات — شبكة الأمان
    // تسجّل الدفعة على الطلب وتُبلغ الأدمن، والعميل يرى نجاحًا فقط لو طُبِّقت.
    const late = await applyLateCardPayment({ orderId, transactionId, amount: receivedAmount, currency: receivedCurrency });
    // duplicate: الويب هوك سبق وسجّل نفس العملية.
    if (late.outcome === "applied" || late.outcome === "duplicate") {
      return NextResponse.json({ status: "paid", total: expectedAmount }, { headers: HEADERS });
    }
    console.error(JSON.stringify({ event: "kashier_return_late_payment", outcome: late.outcome, orderId }));
    return unverified();
  }

  let outcome = null;
  try {
    outcome = await ensurePaidOrder({ orderId, transactionId, store: serverOrderStore });
  } catch (error) {
    console.error(JSON.stringify({ event: "kashier_return_order_failed", code: error?.code || "UNKNOWN", orderId }));
    return NextResponse.json({ status: "pending", code: "ORDER_CREATION_FAILED" }, { status: 503, headers: HEADERS });
  }
  if (!outcome?.ok) {
    return NextResponse.json({ status: "pending", code: outcome?.reason || "ORDER_NOT_READY" }, { status: 503, headers: HEADERS });
  }
  // لو كان الرجوع أول من أنشأ الطلب، شغّل مهامه الآن (إيميل العميل، إيميل
  // الأدمن، الإشعار، العدّادات) بنفس ترتيب الويب هوك، فلا تنتظر وصول الويب
  // هوك. فشلها لا يغيّر الرد: تبقى مستنداتها `retry` للمُشغّل.
  if (!outcome.replay) {
    try {
      await dispatchInBackground(runOrderOutboxInline({ orderId, handlers: checkoutDeliveryHandlers() }));
    } catch (error) {
      console.error(JSON.stringify({ event: "kashier_return_outbox_failed", orderId, code: error?.code || "UNEXPECTED" }));
    }
  }

  const result = { status: "paid", total: expectedAmount };
  if (Number.isSafeInteger(outcome.orderNumber) && outcome.orderNumber >= 1001) result.orderNumber = outcome.orderNumber;
  return NextResponse.json(result, { headers: HEADERS });
}
