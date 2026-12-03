import { describe, expect, it } from "vitest";
import { isStoredOrderAllowed, assertStoredOrderMatches } from "@/lib/orderRequestGuard";
import { OrderStoreError } from "@/lib/serverOrderStore";

describe("orderRequestGuard", () => {
  it("accepts each method only with its matching stored status", () => {
    expect(isStoredOrderAllowed({ paymentMethod: "card", stored: { "Payment Method": "card", "Financial Status": "pending_payment" } })).toBe(true);
    expect(isStoredOrderAllowed({ paymentMethod: "card", stored: { "Payment Method": "card", "Financial Status": "pending" } })).toBe(false);
    expect(isStoredOrderAllowed({ paymentMethod: "cod", stored: { "Payment Method": "cod", "Financial Status": "pending" } })).toBe(true);
    expect(isStoredOrderAllowed({ paymentMethod: "cod", stored: { "Payment Method": "cod", "Financial Status": "paid" } })).toBe(false);
    expect(isStoredOrderAllowed({ paymentMethod: "instapay", stored: { "Payment Method": "instapay", "Financial Status": "pending" } })).toBe(true);
    expect(isStoredOrderAllowed({ paymentMethod: "instapay", stored: { "Payment Method": "card", "Financial Status": "pending" } })).toBe(false);
    expect(isStoredOrderAllowed({ paymentMethod: "card_success", stored: { "Payment Method": "card", "Financial Status": "paid" } })).toBe(true);
    expect(isStoredOrderAllowed({ paymentMethod: "card_success", stored: { "Payment Method": "card_success", "Financial Status": "paid" } })).toBe(true);
    expect(isStoredOrderAllowed({ paymentMethod: "card_success", stored: { "Payment Method": "card", "Financial Status": "pending_payment" } })).toBe(false);
  });

  it("throws before any send when the order is missing or mismatched", async () => {
    const missing = { getData: async () => null };
    await expect(assertStoredOrderMatches({ orderId: "WIND-1-AB", paymentMethod: "cod", store: missing }))
      .rejects.toMatchObject({ code: "ORDER_NOT_FOUND", status: 409 });

    const mismatched = { getData: async () => ({ "Payment Method": "card", "Financial Status": "pending_payment" }) };
    await expect(assertStoredOrderMatches({ orderId: "WIND-1-AB", paymentMethod: "cod", store: mismatched }))
      .rejects.toBeInstanceOf(OrderStoreError);
  });

  it("returns the stored order when it matches", async () => {
    const order = { "Payment Method": "cod", "Financial Status": "pending" };
    const store = { getData: async () => order };
    await expect(assertStoredOrderMatches({ orderId: "WIND-1-AB", paymentMethod: "cod", store })).resolves.toBe(order);
  });
});
