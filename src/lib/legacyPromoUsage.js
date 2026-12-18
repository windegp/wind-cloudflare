import { checkoutFingerprint } from "@/lib/durableCheckout";
import { CUSTOMER_EFFECTS } from "@/lib/checkoutCustomerEffects";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";

/**
 * Record promo-code usage for a legacy (non-durable) order, exactly once.
 *
 * The durable path increments usedCount inside applyCheckoutCustomerEffects,
 * and the checkout page used to increment it client-side for COD/InstaPay —
 * but a legacy card order never incremented it at all, so a single-use code
 * (e.g. the next-order code from the confirmation email) stayed reusable
 * after a card purchase. This is the server-side replacement for both legacy
 * gaps: create-order calls it for every legacy method and the Kashier webhook
 * calls it when it sends the paid confirmation itself.
 *
 * Idempotent per order via the same effects ledger the durable path uses:
 * the ledger row and the promo increment commit atomically, so the webhook
 * and the thank-you page racing (or a retry after a failed email) cannot
 * double-count. Throws on store failure; callers log and continue so a
 * counting failure never blocks the confirmation email.
 */
export async function recordLegacyPromoUsage({ orderId, promo, customerId } = {}, { store = serverOrderStore } = {}) {
  if (!orderId || !promo?.valid || typeof promo.code !== "string" ||
      !/^[A-Za-z0-9_.@+-]{1,200}$/.test(promo.code)) {
    return { recorded: false, reason: "NO_PROMO" };
  }
  const id = await checkoutFingerprint({ orderId: String(orderId), effect: "legacy_promo_usage_v1", code: promo.code });
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await store.get(CUSTOMER_EFFECTS, id)) return { recorded: false, replay: true };
    const promoDoc = await store.get("promoCodes", promo.code);
    if (!promoDoc) throw new OrderStoreError("PROMO_EFFECT_SOURCE_MISSING");
    const usedCount = Number(promoDoc.data.usedCount || 0);
    if (!Number.isFinite(usedCount) || usedCount < 0) throw new OrderStoreError("INVALID_CUSTOMER_COUNTER");
    const usedBy = Array.isArray(promoDoc.data.usedBy) ? promoDoc.data.usedBy : [];
    const identifier = typeof customerId === "string" ? customerId.trim().toLowerCase() : "";
    try {
      await store.commit([
        { collection: CUSTOMER_EFFECTS, id, create: true,
          data: { orderId: String(orderId), type: "legacy_promo_usage", code: promo.code, appliedAt: new Date().toISOString() } },
        { collection: "promoCodes", id: promo.code, version: promoDoc.version, merge: true, data: {
          usedCount: usedCount + 1,
          ...(promo.usageType === "once_per_customer" && identifier
            ? { usedBy: [...new Set([...usedBy, identifier])] } : {}),
        } },
      ]);
      return { recorded: true };
    } catch (error) {
      if (await store.get(CUSTOMER_EFFECTS, id)) return { recorded: false, replay: true };
      if (error.code !== "ORDER_WRITE_CONFLICT") throw error;
    }
  }
  throw new OrderStoreError("CUSTOMER_EFFECT_CONTENTION");
}
