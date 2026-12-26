// ============================================
// 🔎 سؤال كاشير: هل نجح دفع على هذه المحاولة؟
// ============================================
//
// يُسأل قبل استبدال محاولة بطاقة غير مدفوعة (COD أو InstaPay أو محاولة جديدة)
// وقبل إعادة فتح البوابة لنفس المحاولة. الهدف: لا يُستبدل دفع نجح متأخرًا.
//
// التوثيق: GET /v3/payment/orders?search=<merchantOrderId> بمفتاح سري خام في
// Authorization. ملاحظات ملزمة:
//   • search بحث **جزئي** → نطابق merchantOrderId بالكامل على العناصر الراجعة،
//     ولا نفترض أن أول نتيجة هي المطلوبة.
//   • الحالة تُقرأ من transactions[].status، لا من حالة الطلب ولا من الـreconciliation.
//   • أي التباس (شبكة، مهلة، 401/403/5xx، رد غير مقروء، عملية معلّقة) = لا قرار،
//     فلا استبدال.
//   • المفتاح من البيئة فقط، ولا يُسجَّل ولا يُعاد في أي رد.

export const KASHIER_ORDERS_URL = "https://api.kashier.io/v3/payment/orders";
export const LOOKUP_TIMEOUT_MS = 8000;
// مهلة السماح لنتيجة غير معروفة: بعدها تُعدّ المحاولة ميتة فيكمل العميل.
// العمر يُحسب من createdAt السيرفري للمحاولة، لا من أي تاريخ في رد كاشير.
export const KASHIER_UNKNOWN_GRACE_MS = 30 * 60 * 1000;
const ORDER_ID = /^WIND-[A-Za-z0-9-]{8,100}$/;
// أكواد الاستجابة التي تعني أن الدفع أُتمّ فعلًا؛ ما عداها (AUTHENTICATION_IN_PROGRESS
// أو PENDING) يبقى «غير معروف»، فلا استبدال.
const NOT_PAID_ORDER_STATUS = new Set(["FAILED", "CANCELLED", "REVERSED", "EXPIRED", "REJECTED"]);

/** نتيجة السؤال: paid | failed | none | unknown | invalid_order_id | not_configured */
export function decideLookupOutcome({ items, merchantOrderId }) {
  const rows = Array.isArray(items) ? items : [];
  // مطابقة تامة: البحث جزئي وقد يرجع طلبات أخرى.
  const match = rows.find((row) => String(row?.merchantOrderId ?? "") === String(merchantOrderId));
  if (!match) return { outcome: "none" };
  const transactions = Array.isArray(match.transactions) ? match.transactions : [];
  const payments = transactions.filter((tx) => String(tx?.operation ?? "").toLowerCase() === "pay");
  const considered = payments.length ? payments : transactions;
  const last = considered.length ? considered[considered.length - 1] : null;
  if (!last) return { outcome: "none", orderFound: true, lastTransaction: null };
  const orderStatus = String(match.status ?? "").toUpperCase();
  const evidence = {
    orderStatus: { path: `data[${rows.indexOf(match)}].status`, value: orderStatus },
    transaction: {
      path: `data[${rows.indexOf(match)}].transactions[${Math.max(considered.indexOf(last), 0)}]`,
      operation: String(last.operation ?? ""),
      status: String(last.status ?? "").toUpperCase(),
      responseCode: String(last.transactionResponseCode ?? ""),
    },
    envelopeUsedForDecision: false,
  };
  const summary = { orderFound: true, status: orderStatus, responseCode: evidence.transaction.responseCode,
    transactionId: String(last.transactionId ?? ""), evidence,
    amount: Number.isFinite(Number(last.amount)) ? Number(last.amount) : null,
    currency: String(last.currency ?? "").toUpperCase() };
  // القرار من حالة الطلب وحدها: غلاف الرد (status: SUCCESS) لا يُستخدم إطلاقًا،
  // و`transactions[].status` وحده لا يكفي (3DS يبدأ بـSUCCESS ثم لا يكتمل).
  if (orderStatus === "CAPTURED") return { outcome: "paid", ...summary };
  if (NOT_PAID_ORDER_STATUS.has(orderStatus)) return { outcome: "failed", ...summary };
  // البنك رفض: الطلب قد يبقى مفتوحًا لمحاولة أخرى، لكن آخر عملية دفع فشلت
  // صراحة ولا عملية ناجحة أو معلّقة غيرها. لا يُحبس العميل عن COD.
  const statuses = considered.map((tx) => String(tx?.status ?? "").toUpperCase());
  if (["FAILURE", "FAILED", "DECLINED"].includes(statuses[statuses.length - 1]) &&
      statuses.every((status) => ["FAILURE", "FAILED", "DECLINED"].includes(status))) {
    return { outcome: "failed", ...summary };
  }
  return { outcome: "unknown", ...summary };
}

/**
 * سؤال كاشير عن طلب واحد. لا يرمي: أي فشل يعود unknown.
 * { outcome, orderFound?, status?, responseCode?, transactionId?, httpStatus? }
 */
export async function lookupKashierOrder({ orderId, fetchImpl = fetch, secret = process.env.KASHIER_SECRET_KEY,
  timeoutMs = LOOKUP_TIMEOUT_MS } = {}) {
  if (!ORDER_ID.test(String(orderId ?? ""))) return { outcome: "invalid_order_id" };
  if (!secret) return { outcome: "not_configured" };
  const url = `${KASHIER_ORDERS_URL}?search=${encodeURIComponent(orderId)}`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: secret, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (_) {
    return { outcome: "unknown", reason: "network_or_timeout" };
  }
  if (!response?.ok) return { outcome: "unknown", httpStatus: response?.status ?? 0, reason: "http_error" };
  let body = null;
  try { body = await response.json(); } catch (_) { body = null; }
  if (!body || String(body.status ?? "").toUpperCase() !== "SUCCESS" || !Array.isArray(body.data)) {
    return { outcome: "unknown", httpStatus: response.status, reason: "unreadable_response" };
  }
  return { ...decideLookupOutcome({ items: body.data, merchantOrderId: orderId }), httpStatus: response.status };
}

/** هل يمنع هذا القرار الاستبدال؟ (كل ما ليس نجاحًا مؤكدًا أو فشلًا/غيابًا مؤكدًا). */
export function lookupBlocksReplacement(result) {
  // خطأ إعداد (مفتاح غائب أو مرفوض) لن يتغير بالانتظار، وكان يوقف COD وإعادة
  // المحاولة لكل العملاء. تغطيه شبكة أمان الدفع المتأخر، ونسجّله.
  if (result?.outcome === "not_configured" || [401, 403].includes(result?.httpStatus)) {
    console.error(JSON.stringify({ event: "kashier_lookup_misconfigured", httpStatus: result.httpStatus ?? null }));
    return false;
  }
  return !["paid", "failed", "none"].includes(result?.outcome);
}
