// حلّ معرّف مستند الطلب من معرّف الرابط — نفس منطق صفحة التفاصيل.
// طلبات WIND/DRAFT وطلبات Shopify (#...) تُستخدم كما هي؛
// أي معرّف آخر (رقم Shopify بلا #) يُضاف له #.
export function resolveOrderDocId(rawId) {
  const decodedId = decodeURIComponent(String(rawId ?? "")).trim();
  if (
    decodedId.startsWith("WIND") ||
    decodedId.startsWith("DRAFT") ||
    decodedId.startsWith("#")
  ) {
    return decodedId;
  }
  return `#${decodedId}`;
}
