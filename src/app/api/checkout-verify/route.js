import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyCheckoutQuote } from "@/lib/checkoutQuoteToken";
import { KASHIER_RETURN_FIELDS, verifyKashierReturnSignature } from "@/lib/kashierReturn";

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

  // مسار البطاقة فقط، وعلى محاولة ما زالت قابلة للدفع (أو مدفوعة بالفعل).
  if (stored.paymentMethod !== "card") return unverified();
  if (!["pending_payment", "paid"].includes(stored.status)) return unverified();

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

  const expectedAmount = Number(stored.financials?.total);
  const expectedCurrency = String(stored.financials?.currency || "EGP").toUpperCase();
  const receivedAmount = Number(params.amount);
  const receivedCurrency = String(params.currency || "").toUpperCase();
  if (!Number.isFinite(expectedAmount) || !Number.isFinite(receivedAmount) ||
      Math.abs(expectedAmount - receivedAmount) > 0.01 ||
      receivedCurrency !== expectedCurrency) {
    console.error(JSON.stringify({ event: "kashier_return_rejected", reason: "AMOUNT_OR_CURRENCY_MISMATCH", orderId }));
    return unverified();
  }

  // لا كتابة هنا إطلاقًا: الويب هوك هو من يحوّل الطلب إلى paid ويرسل الإيميل.
  const result = { status: "paid", total: expectedAmount };
  if (Number.isSafeInteger(stored.orderNumber) && stored.orderNumber >= 1001) result.orderNumber = stored.orderNumber;
  return NextResponse.json(result, { headers: HEADERS });
}
