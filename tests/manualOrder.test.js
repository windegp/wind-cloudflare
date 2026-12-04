// Tests for the manual (admin-created) order input: validation, the
// deterministic order id that makes double submits idempotent, and the
// guarantee that no price from the browser reaches the pricing engine.
import { describe, expect, it } from "vitest";
import {
  MANUAL_ORDER_PAYMENT_METHODS,
  ManualOrderError,
  manualOrderId,
  normalizeManualOrderInput,
} from "@/lib/manualOrder";

const REQUEST_ID = "550e8400-e29b-41d4-a716-446655440000";

const CUSTOMER = {
  email: "Customer@Example.com ",
  phone: "01012345678",
  firstName: "إسلام",
  lastName: "عبد الحكيم",
  address: "١٢ شارع التحرير",
  city: "الدقي",
  governorate: "الجيزة",
};

const LINE = {
  productId: "prod-1",
  productHandle: "shirt",
  selectedColor: "أسود",
  selectedSize: "L",
  quantity: 2,
  image: "https://example.com/a.jpg",
};

function input(overrides = {}) {
  return { requestId: REQUEST_ID, paymentMethod: "cod", customer: { ...CUSTOMER }, lines: [{ ...LINE }], ...overrides };
}

describe("manualOrderId", () => {
  it("derives the order id from the page's attempt key", () => {
    expect(manualOrderId(REQUEST_ID)).toBe(`WIND-${REQUEST_ID}`);
  });

  it("rejects a key that could not be an order id", () => {
    expect(() => manualOrderId("short")).toThrow(ManualOrderError);
    expect(() => manualOrderId("has spaces here")).toThrow(ManualOrderError);
    expect(() => manualOrderId("")).toThrow(ManualOrderError);
  });
});

describe("normalizeManualOrderInput", () => {
  it("accepts a complete order and normalizes the customer", () => {
    const result = normalizeManualOrderInput(input());
    expect(result.orderId).toBe(`WIND-${REQUEST_ID}`);
    expect(result.paymentMethod).toBe("cod");
    expect(result.customer.email).toBe("customer@example.com");
    expect(result.cartItems).toEqual([
      {
        id: "prod-1",
        productId: "prod-1",
        productHandle: "shirt",
        selectedColor: "أسود",
        selectedSize: "L",
        qty: 2,
        image: "https://example.com/a.jpg",
      },
    ]);
  });

  it("drops any price the browser sends", () => {
    const result = normalizeManualOrderInput(
      input({ lines: [{ ...LINE, price: 1, total: 1, item_price: 1 }] }),
    );
    expect(result.cartItems[0]).not.toHaveProperty("price");
    expect(result.cartItems[0]).not.toHaveProperty("total");
    expect(result.cartItems[0]).not.toHaveProperty("item_price");
  });

  it("requires a valid customer email", () => {
    expect(() => normalizeManualOrderInput(input({ customer: { ...CUSTOMER, email: "" } })))
      .toThrow(/إيميل/);
    expect(() => normalizeManualOrderInput(input({ customer: { ...CUSTOMER, email: "nope" } })))
      .toThrow(/إيميل/);
  });

  it("requires the delivery fields the canonical checkout requires", () => {
    for (const field of ["phone", "firstName", "address", "city", "governorate"]) {
      expect(() => normalizeManualOrderInput(input({ customer: { ...CUSTOMER, [field]: "" } })))
        .toThrow(ManualOrderError);
    }
    expect(() => normalizeManualOrderInput(input({ customer: { ...CUSTOMER, phone: "0101234" } })))
      .toThrow(/11/);
  });

  it("allows COD and InstaPay only", () => {
    expect(MANUAL_ORDER_PAYMENT_METHODS).toEqual(["cod", "instapay"]);
    expect(normalizeManualOrderInput(input({ paymentMethod: "instapay" })).paymentMethod).toBe("instapay");
    expect(() => normalizeManualOrderInput(input({ paymentMethod: "card" })))
      .toThrow(/COD أو InstaPay/);
  });

  it("requires at least one line with a sane quantity", () => {
    expect(() => normalizeManualOrderInput(input({ lines: [] }))).toThrow(/منتج واحد/);
    expect(() => normalizeManualOrderInput(input({ lines: [{ ...LINE, quantity: 0 }] }))).toThrow(ManualOrderError);
    expect(() => normalizeManualOrderInput(input({ lines: [{ ...LINE, quantity: 21 }] }))).toThrow(ManualOrderError);
    expect(() => normalizeManualOrderInput(input({ lines: [{ ...LINE, productId: "", productHandle: "" }] })))
      .toThrow(/معرّف/);
  });

  it("upper-cases the promo code and trims it", () => {
    expect(normalizeManualOrderInput(input({ promoCode: " welcome10 " })).promoCode).toBe("WELCOME10");
    expect(normalizeManualOrderInput(input()).promoCode).toBe("");
  });
});

describe("normalizeManualOrderInput — test order flag", () => {
  it("keeps isTest only when it is a boolean true", () => {
    expect(normalizeManualOrderInput(input({ isTest: true })).isTest).toBe(true);
    expect(normalizeManualOrderInput(input({ isTest: false })).isTest).toBe(false);
    expect(normalizeManualOrderInput(input({ isTest: "true" })).isTest).toBe(false);
    expect(normalizeManualOrderInput(input({ isTest: 1 })).isTest).toBe(false);
    expect(normalizeManualOrderInput(input()).isTest).toBe(false);
  });
});
