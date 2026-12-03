import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";

const RULES = {
  card: { methods: ["card"], statuses: ["pending_payment"] },
  cod: { methods: ["cod"], statuses: ["pending"] },
  instapay: { methods: ["instapay"], statuses: ["pending"] },
  card_success: { methods: ["card", "card_success"], statuses: ["paid"] },
};

/** The request method and the stored order must describe the same attempt. */
export function isStoredOrderAllowed({ paymentMethod, stored } = {}) {
  const rule = RULES[paymentMethod];
  if (!rule || !stored) return false;
  const method = String(stored["Payment Method"] || "").trim().toLowerCase();
  const status = String(stored["Financial Status"] || "").trim().toLowerCase();
  return rule.methods.includes(method) && rule.statuses.includes(status);
}

/** Read the order before any email, push, or iframe data is produced. */
export async function assertStoredOrderMatches({ orderId, paymentMethod, store = serverOrderStore } = {}) {
  const order = await store.getData("Orders", orderId);
  if (!order) throw new OrderStoreError("ORDER_NOT_FOUND", 409);
  if (!isStoredOrderAllowed({ paymentMethod, stored: order })) {
    throw new OrderStoreError("ORDER_STATE_MISMATCH", 409);
  }
  return order;
}
