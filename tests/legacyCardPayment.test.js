import { describe, expect, it, vi } from "vitest";
import { verifyLegacyCardPaid } from "@/lib/legacyCardPayment";
import { OrderStoreError } from "@/lib/serverOrderStore";

const orderId = "WIND-73183-B5";
const quote = { total: 917 };
const paidOrder = {
  "Financial Status": "paid",
  "Payment Method": "card",
  "Payment Reference": "kashier-txn-123",
  Total: 917,
  Currency: "EGP",
};

const verifyWith = async (order, args = { orderId, quote }) => {
  const store = { getData: vi.fn(async () => order) };
  const result = await verifyLegacyCardPaid(args, { store });
  return { result, store };
};

describe("verifyLegacyCardPaid", () => {
  it("rejects a pending card order", async () => {
    const { result } = await verifyWith({ ...paidOrder, "Financial Status": "pending_payment" });
    expect(result).toEqual({ paid: false, reason: "NOT_PAID" });
  });

  it("accepts a paid card order with a Kashier reference and matching total", async () => {
    const { result } = await verifyWith(paidOrder);
    expect(result.paid).toBe(true);
    expect(result.quote.total).toBe(917);
  });

  it("rejects a paid order without a provider reference", async () => {
    const { result } = await verifyWith({ ...paidOrder, "Payment Reference": "  " });
    expect(result).toEqual({ paid: false, reason: "MISSING_PAYMENT_REFERENCE" });
  });

  it("rejects a paid order whose total does not match the signed quote", async () => {
    const { result } = await verifyWith({ ...paidOrder, Total: 1 });
    expect(result).toEqual({ paid: false, reason: "TOTAL_MISMATCH" });
  });

  it("rejects a paid order that was not a card payment", async () => {
    const { result } = await verifyWith({ ...paidOrder, "Payment Method": "cod" });
    expect(result).toEqual({ paid: false, reason: "PAYMENT_METHOD_MISMATCH" });
  });

  it("returns not found without exposing the order", async () => {
    const { result } = await verifyWith(null);
    expect(result).toEqual({ paid: false, reason: "ORDER_NOT_FOUND" });
  });

  it("allows an expired quote only through the signed-token path", async () => {
    const verify = vi.fn(async () => quote);
    const store = { getData: vi.fn(async () => paidOrder) };
    const result = await verifyLegacyCardPaid(
      { orderId, quoteToken: "expired-token" },
      { store, verify }
    );
    expect(result.paid).toBe(true);
    expect(verify).toHaveBeenCalledWith("expired-token", orderId, { allowExpired: true });
  });

  it("uses an already-read order without a second store read", async () => {
    const store = { getData: vi.fn() };
    const result = await verifyLegacyCardPaid({ orderId, quote, order: paidOrder }, { store });
    expect(result.paid).toBe(true);
    expect(store.getData).not.toHaveBeenCalled();
  });

  it("rejects durable ids on the legacy path", async () => {
    await expect(verifyLegacyCardPaid({ orderId: "WIND-D-12345678-1234-4123-8123-123456789012", quote }))
      .rejects.toMatchObject({ code: "INVALID_ORDER_ID" });
  });

  it("fails closed on an invalid token", async () => {
    const store = { getData: vi.fn() };
    await expect(verifyLegacyCardPaid({ orderId, quoteToken: "bad" }, { store, verify: async () => null }))
      .rejects.toBeInstanceOf(OrderStoreError);
  });
});
