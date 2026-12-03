/** Durable status UI belongs only to durable order IDs, never to an empty legacy receipt. */
export function resolveThankYouState(orderId, records = []) {
  const durableId = typeof orderId === "string" && orderId.startsWith("WIND-D-");
  const parsed = records.flatMap(value => {
    if (!value) return [];
    try { const item = JSON.parse(value); return item && typeof item === "object" ? [item] : []; }
    catch (_) { return []; }
  });
  const receipt = orderId ? parsed.find(item => item.orderId === orderId) : parsed[0];
  const durable = durableId || (!orderId && receipt?.durable === true);
  return { durable, receipt: receipt || null };
}

/**
 * Kashier's redirect after payment (observed with wallet payments) puts Kashier's
 * own UUID in the orderId query param; our real order id arrives in merchantOrderId.
 * Pick whichever param looks like our id (WIND-...). If neither does, return null so
 * the page falls back to the locally stored receipt instead of matching nothing.
 */
export function resolveThankYouOrderId(orderIdParam, merchantOrderIdParam) {
  return [merchantOrderIdParam, orderIdParam].find(
    (value) => typeof value === "string" && value.startsWith("WIND-")
  ) ?? null;
}

/**
 * Kashier's hosted checkout has one redirect target (`merchantRedirect`) and a
 * boolean `failureRedirect` switch. On a failed attempt it still lands on the
 * merchant redirect, with `paymentStatus=FAILURE`. Treat that as a failure
 * redirect so the thank-you page sends the customer to the failure page
 * instead of showing a confirmation page.
 */
export const CHECKOUT_FAILURE_PATH = "/failure";

export function isKashierFailureRedirect(paymentStatus) {
  return String(paymentStatus || "").toUpperCase() === "FAILURE";
}

/** Only legacy card receipts belong to the Kashier paid-confirmation branch. */
export function isLegacyCardReceipt(receipt) {
  const method = String(receipt?.paymentMethod || "").toLowerCase();
  return method === "card" || method === "card_success";
}
