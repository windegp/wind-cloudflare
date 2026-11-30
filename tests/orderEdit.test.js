// Tests for src/lib/orderEdit.js — pure order-edit math shared by the
// server route (source of truth) and the admin UI preview.
import { describe, expect, it } from "vitest";
import {
  MANUAL_OVERRIDE_CAP_EGP,
  computeEditTotals,
  diffLines,
  discountPerUnit,
  hasBundleLine,
  isOfferBenefitLine,
  lineKey,
  lineNet,
  round2,
  settlementType,
  toAmount,
  validateManualOverride,
} from "@/lib/orderEdit";

describe("toAmount / round2", () => {
  it("parses numbers, numeric strings and EGP-formatted strings", () => {
    expect(toAmount(795)).toBe(795);
    expect(toAmount("1,650")).toBe(1650);
    expect(toAmount("1650 EGP")).toBe(1650);
    expect(toAmount(null)).toBe(0);
    expect(toAmount("abc")).toBe(0);
  });

  it("rounds to piastres", () => {
    expect(round2(10.005)).toBe(10.01);
    expect(round2(7.994)).toBe(7.99);
  });
});

describe("isOfferBenefitLine / hasBundleLine / lineKey", () => {
  it("locks offer-benefit, free and gift-selection lines", () => {
    expect(isOfferBenefitLine({ isOfferBenefit: true })).toBe(true);
    expect(isOfferBenefitLine({ isFree: true })).toBe(true);
    expect(isOfferBenefitLine({ isCustomerChoiceGiftSelection: true })).toBe(true);
    expect(isOfferBenefitLine({ isAutoAddedOfferGift: true })).toBe(true);
    expect(isOfferBenefitLine({ price: 795 })).toBe(false);
    expect(isOfferBenefitLine(null)).toBe(false);
  });

  it("detects bundle lines", () => {
    expect(hasBundleLine({ bundleGroupId: "g1" })).toBe(true);
    expect(hasBundleLine({ bundleRole: "child" })).toBe(true);
    expect(hasBundleLine({ price: 10 })).toBe(false);
  });

  it("matches lines case-insensitively by product + color + size", () => {
    const a = { productId: "P1", selectedColor: "Burgundy", selectedSize: "One Size" };
    const b = { productHandle: "p1", selectedColor: "burgundy", selectedSize: "one size" };
    expect(lineKey(a)).toBe(lineKey(b));
  });
});

describe("discountPerUnit / lineNet", () => {
  it("computes a percent discount per unit", () => {
    expect(discountPerUnit(795, { type: "percent", value: 10 })).toBe(79.5);
    expect(lineNet(795, 2, { type: "percent", value: 10 })).toEqual({
      unitPrice: 795,
      discountPerUnit: 79.5,
      effectiveUnitPrice: 715.5,
      net: 1431,
    });
  });

  it("computes a fixed discount per unit", () => {
    expect(discountPerUnit(795, { type: "fixed", value: 100 })).toBe(100);
    expect(lineNet(795, 2, { type: "fixed", value: 100 }).net).toBe(1390);
  });

  it("returns 0 for no discount and null for invalid discounts", () => {
    expect(discountPerUnit(795, null)).toBe(0);
    expect(lineNet(795, 1, null).net).toBe(795);
    expect(discountPerUnit(795, { type: "percent", value: 0 })).toBeNull();
    expect(discountPerUnit(795, { type: "percent", value: 101 })).toBeNull();
    expect(discountPerUnit(795, { type: "fixed", value: 800 })).toBeNull();
    expect(discountPerUnit(795, { type: "bogus", value: 10 })).toBeNull();
  });
});

describe("computeEditTotals", () => {
  const offerLines = [
    { price: 0, quantity: 1 },
  ];

  it("totals paid lines + frozen offer lines + frozen shipping", () => {
    const t = computeEditTotals({
      lines: [{ unitPrice: 795, quantity: 2, discount: null }],
      offerLines,
      shipping: 60,
      originalDiscountAmount: 0,
      orderDiscount: null,
    });
    expect(t).toEqual({
      subtotal: 1590,
      orderDiscountAmount: 0,
      discountAmount: 0,
      shipping: 60,
      total: 1650,
    });
  });

  it("applies a per-line discount then a percent order discount", () => {
    const t = computeEditTotals({
      lines: [{ unitPrice: 795, quantity: 2, discount: { type: "percent", value: 10 } }],
      offerLines: [],
      shipping: 0,
      originalDiscountAmount: 0,
      orderDiscount: { type: "percent", value: 10 },
    });
    // lines: 2 × 715.5 = 1431; order discount 10% = 143.1; total 1287.9
    expect(t.subtotal).toBe(1431);
    expect(t.orderDiscountAmount).toBe(143.1);
    expect(t.total).toBe(1287.9);
  });

  it("keeps the frozen original discount and adds a fixed order discount", () => {
    const t = computeEditTotals({
      lines: [{ unitPrice: 795, quantity: 1, discount: null }],
      offerLines: [],
      shipping: 60,
      originalDiscountAmount: 100,
      orderDiscount: { type: "fixed", value: 50 },
    });
    expect(t.discountAmount).toBe(150);
    expect(t.total).toBe(795 - 150 + 60);
  });

  it("returns null for an invalid order discount", () => {
    expect(
      computeEditTotals({
        lines: [{ unitPrice: 100, quantity: 1, discount: null }],
        offerLines: [],
        shipping: 0,
        originalDiscountAmount: 0,
        orderDiscount: { type: "fixed", value: 500 },
      }),
    ).toBeNull();
    expect(
      computeEditTotals({
        lines: [{ unitPrice: 100, quantity: 1, discount: null }],
        offerLines: [],
        shipping: 0,
        originalDiscountAmount: 0,
        orderDiscount: { type: "percent", value: 101 },
      }),
    ).toBeNull();
  });
});

describe("validateManualOverride", () => {
  const base = { computedTotal: 1650, reason: "خصم شفوي", role: "admin" };

  it("allows no override", () => {
    expect(validateManualOverride({ ...base, manualTotal: null })).toBeNull();
    expect(validateManualOverride({ ...base, manualTotal: "" })).toBeNull();
  });

  it("allows a capped reduction by owner/admin with a reason", () => {
    expect(validateManualOverride({ ...base, manualTotal: 1550 })).toBeNull();
    expect(
      validateManualOverride({ ...base, manualTotal: 1450, role: "owner" }),
    ).toBeNull(); // exactly the 200 cap
  });

  it("rejects increases, missing reasons, over-cap and non-admin roles", () => {
    expect(validateManualOverride({ ...base, manualTotal: 1700 })).toBe(
      "manual_override_increase_forbidden",
    );
    expect(validateManualOverride({ ...base, manualTotal: 1550, reason: " " })).toBe(
      "manual_override_reason_required",
    );
    expect(validateManualOverride({ ...base, manualTotal: 1400 })).toBe(
      "manual_override_cap_exceeded",
    );
    expect(validateManualOverride({ ...base, manualTotal: 1550, role: "orders" })).toBe(
      "manual_override_forbidden",
    );
    expect(validateManualOverride({ ...base, manualTotal: -5 })).toBe(
      "manual_override_invalid",
    );
  });

  it("exposes the 200 EGP cap", () => {
    expect(MANUAL_OVERRIDE_CAP_EGP).toBe(200);
  });
});

describe("settlementType", () => {
  it("classifies COD vs online settlements", () => {
    expect(settlementType("cod", 1650, 1750)).toBe("cod_collect");
    expect(settlementType("cod", 1650, 1550)).toBe("cod_less");
    expect(settlementType("cod", 1650, 1650)).toBe("cod_unchanged");
    expect(settlementType("card", 1650, 1650)).toBe("online_unchanged");
    expect(settlementType("instapay", 1650, 1650)).toBe("online_unchanged");
    // المدفوع أونلاين: فرق الإجمالي تسوية يدوية (رد/تحصيل) — لا رفض.
    expect(settlementType("card", 1650, 1750)).toBe("online_collect");
    expect(settlementType("card", 1650, 1550)).toBe("online_refund");
    expect(settlementType("instapay", 1650, 1550)).toBe("online_refund");
  });
});

describe("diffLines", () => {
  const oldLines = [
    { productId: "p1", selectedColor: "burgundy", selectedSize: "One Size", quantity: 2, price: 795 },
    { productId: "p2", selectedColor: "blue", selectedSize: "One Size", quantity: 1, price: 725 },
  ];

  it("reports added, removed and quantity-changed lines", () => {
    const d = diffLines(oldLines, [
      { productId: "p1", selectedColor: "burgundy", selectedSize: "One Size", quantity: 1, price: 795 },
      { productId: "p3", selectedColor: "pink", selectedSize: "One Size", quantity: 1, price: 650 },
    ]);
    expect(d.removed).toHaveLength(1);
    expect(d.removed[0].title).toBeDefined();
    expect(d.added).toHaveLength(1);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]).toMatchObject({ oldQuantity: 2, newQuantity: 1 });
  });

  it("reports no changes for identical lines", () => {
    expect(diffLines(oldLines, oldLines)).toEqual({ added: [], removed: [], changed: [] });
  });
});
