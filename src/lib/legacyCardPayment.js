import { verifyCheckoutQuote } from "@/lib/checkoutQuoteToken";
import { serverOrderStore, OrderStoreError } from "@/lib/serverOrderStore";

const LEGACY_ORDER_ID = /^WIND-(?!D-)[A-Za-z0-9-]{8,100}$/;

/**
 * A legacy card order is only safe to confirm after the Kashier webhook has
 * written both the paid status and the provider transaction reference. The
 * signed quote is still checked so the caller cannot swap in another order's
 * totals. Expiry is ignored here: a real payment can land after the 24h quote
 * window, and the signature + order binding are what prove the amount.
 */
export async function verifyLegacyCardPaid(
  { orderId, quoteToken, quote, order } = {},
  { store = serverOrderStore, verify = verifyCheckoutQuote } = {}
) {
  if (typeof orderId !== "string" || !LEGACY_ORDER_ID.test(orderId)) {
    throw new OrderStoreError("INVALID_ORDER_ID", 400);
  }
  const signedQuote = quote || await verify(quoteToken, orderId, { allowExpired: true });
  if (!signedQuote) throw new OrderStoreError("INVALID_CHECKOUT_CREDENTIAL", 401);

  const orderData = order || await store.getData("Orders", orderId);
  if (!orderData) return { paid: false, reason: "ORDER_NOT_FOUND" };

  const status = String(orderData["Financial Status"] || "").trim().toLowerCase();
  const reference = typeof orderData["Payment Reference"] === "string" ? orderData["Payment Reference"].trim() : "";
  const method = String(orderData["Payment Method"] || "").trim().toLowerCase();
  const expected = Number(signedQuote.total);
  const actual = Number(orderData.Total);
  const currency = String(orderData.Currency || "EGP").trim().toUpperCase();

  if (status !== "paid") return { paid: false, reason: "NOT_PAID" };
  if (!reference) return { paid: false, reason: "MISSING_PAYMENT_REFERENCE" };
  if (!["card", "card_success"].includes(method)) return { paid: false, reason: "PAYMENT_METHOD_MISMATCH" };
  if (!Number.isFinite(expected) || !Number.isFinite(actual) || Math.abs(expected - actual) > 0.01) {
    return { paid: false, reason: "TOTAL_MISMATCH" };
  }
  if (currency !== "EGP") return { paid: false, reason: "CURRENCY_MISMATCH" };

  return { paid: true, quote: signedQuote, order: orderData };
}
