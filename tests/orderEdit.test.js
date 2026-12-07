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
  isGiftLine,
  buildEditablePaidLines,
  buildOriginalAutoGiftSelections,
  buildOriginalSelectGiftSelections,
  colorImageFor,
  lineKey,
  lineNet,
  round2,
  settlementType,
  toAmount,
  currentCustomer,
  validateCustomerEdit,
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

describe("isGiftLine / buildEditablePaidLines (discounted paid units stay editable)", () => {
  it("treats only real gifts as gift lines", () => {
    expect(isGiftLine({ isAutoAddedOfferGift: true })).toBe(true);
    expect(isGiftLine({ isCustomerChoiceGiftSelection: true })).toBe(true);
    expect(isGiftLine({ isFree: true })).toBe(true);
    // وحدة مدفوعة أخذت خصم عرض — ليست هدية
    expect(isGiftLine({ isOfferBenefit: true, isFree: false, price: 477 })).toBe(false);
    expect(isGiftLine({ price: 795 })).toBe(false);
    expect(isGiftLine(null)).toBe(false);
  });

  it("keeps every paid product when an offer discounts one of them (the reported bug)", () => {
    // طلب بمنتجين تحت عرض "القطعة الثانية بخصم 40%": محرك الأسعار يعلّم
    // الوحدة المخفَّضة بـ isOfferBenefit=true — كانت تختفي من شاشة التعديل.
    const stored = [
      { productId: "p1", productHandle: "a", selectedColor: "black", selectedSize: "M", quantity: 1, price: 795 },
      { productId: "p2", productHandle: "b", selectedColor: "blue", selectedSize: "L", quantity: 1, price: 477, isOfferBenefit: true, isFree: false },
    ];
    const lines = buildEditablePaidLines(stored);
    expect(lines.map((l) => l.productId).sort()).toEqual(["p1", "p2"]);
  });

  it("merges a split discounted unit back into its variant line", () => {
    // قطعتان من نفس المنتج، الثانية مخفَّضة: سطران بنفس المتغيّر → سطر واحد بكمية 2.
    const stored = [
      { productId: "p1", productHandle: "a", selectedColor: "black", selectedSize: "M", quantity: 1, price: 795 },
      { productId: "p1", productHandle: "a", selectedColor: "black", selectedSize: "M", quantity: 1, price: 477, isOfferBenefit: true, isFree: false },
    ];
    const lines = buildEditablePaidLines(stored);
    expect(lines).toHaveLength(1);
    expect(lines[0].quantity).toBe(2);
  });

  it("excludes auto gifts, free units and customer-choice gifts", () => {
    const stored = [
      { productId: "p1", productHandle: "a", quantity: 1, price: 795 },
      { productId: "g1", productHandle: "g", quantity: 1, price: 0, isOfferBenefit: true, isFree: true },
      { productId: "g2", productHandle: "h", quantity: 1, price: 0, isAutoAddedOfferGift: true },
      { productId: "g3", productHandle: "i", quantity: 1, price: 0, isCustomerChoiceGiftSelection: true },
    ];
    const lines = buildEditablePaidLines(stored);
    expect(lines.map((l) => l.productId)).toEqual(["p1"]);
  });
});

describe("colorImageFor (storefront color-image rule)", () => {
  const product = {
    images: ["https://cdn.example/default.jpg"],
    mainImage: "main.jpg",
    colorSwatches: {
      burgundy: "https://cdn.example/burgundy.jpg",
      black: "#111111",
      beige: "/images/products/hoodie/beige.jpg",
    },
  };
  it("uses the swatch when it is an image URL", () => {
    expect(colorImageFor(product, "burgundy")).toBe("https://cdn.example/burgundy.jpg");
  });
  it("uses the swatch when it is an image path", () => {
    expect(colorImageFor(product, "beige")).toBe("/images/products/hoodie/beige.jpg");
  });
  it("falls back to the default image for hex swatches", () => {
    expect(colorImageFor(product, "black")).toBe("https://cdn.example/default.jpg");
  });
  it("falls back for unknown color, empty color, or bad product", () => {
    expect(colorImageFor(product, "green")).toBe("https://cdn.example/default.jpg");
    expect(colorImageFor(product, "")).toBe("https://cdn.example/default.jpg");
    expect(colorImageFor(null, "burgundy")).toBe("");
    expect(colorImageFor({ mainImage: "m.jpg" }, "x")).toBe("m.jpg");
  });
});

describe("buildOriginalAutoGiftSelections (customer's gift color is preserved)", () => {
  it("hydrates the original gift color/size/image keyed like the panel does", () => {
    const stored = [
      { productId: "p1", productHandle: "a", quantity: 1, price: 795 },
      {
        productId: "g1",
        productHandle: "gift-hoodie",
        selectedColor: "olive",
        selectedSize: "L",
        image: "https://img/olive.png",
        isAutoAddedOfferGift: true,
        isFree: true,
        offerId: "offer-1",
      },
    ];
    const map = buildOriginalAutoGiftSelections(stored);
    expect(Object.keys(map)).toEqual(["offer-gift:offer-1:gift-hoodie"]);
    expect(map["offer-gift:offer-1:gift-hoodie"]).toEqual({
      productId: "g1",
      productHandle: "gift-hoodie",
      selectedColor: "olive",
      selectedSize: "L",
      image: "https://img/olive.png",
    });
  });

  it("keeps the original color even when it looks 'unavailable' — preservation is deliberate", () => {
    // قرار المالك: اللون الأصلي يُحفظ حتى لو خلص من المخزون (قد تكون القطعة جُهّزت).
    // لا يوجد أي فحص توافر هنا؛ الفحص الوحيد في السيرفر هو وجود المتغيّر نفسه.
    const stored = [
      {
        productId: "g1",
        productHandle: "gift-hoodie",
        selectedColor: "burgundy",
        selectedSize: "",
        image: "",
        isAutoAddedOfferGift: true,
        offerId: "offer-1",
      },
    ];
    const map = buildOriginalAutoGiftSelections(stored);
    expect(map["offer-gift:offer-1:gift-hoodie"].selectedColor).toBe("burgundy");
  });

  it("ignores paid lines, discounted paid units and non-gift lines", () => {
    const stored = [
      { productId: "p1", productHandle: "a", quantity: 1, price: 795 },
      { productId: "p2", productHandle: "b", quantity: 1, price: 477, isOfferBenefit: true, isFree: false },
      { productId: "g1", productHandle: "g", isAutoAddedOfferGift: true }, // بلا offerId — يُتجاهل
    ];
    expect(buildOriginalAutoGiftSelections(stored)).toEqual({});
  });

  it("keeps the first line when an offer gift appears twice", () => {
    const stored = [
      { productId: "g1", productHandle: "g", selectedColor: "olive", isAutoAddedOfferGift: true, offerId: "o" },
      { productId: "g1", productHandle: "g", selectedColor: "black", isAutoAddedOfferGift: true, offerId: "o" },
    ];
    expect(buildOriginalAutoGiftSelections(stored)["offer-gift:o:g"].selectedColor).toBe("olive");
  });
});

describe("buildOriginalSelectGiftSelections (chosen gifts stay chosen)", () => {
  it("hydrates chosen gift lines with their identity and color", () => {
    const stored = [
      { productId: "p1", productHandle: "a", quantity: 1, price: 795 },
      {
        productId: "g9",
        productHandle: "gift-cap",
        productTitle: "كاب هدية",
        giftSelectionId: "sel-1",
        offerId: "offer-choice",
        selectedColor: "beige",
        selectedSize: "M",
        image: "https://img/beige.png",
        isCustomerChoiceGiftSelection: true,
        isFree: true,
      },
    ];
    const list = buildOriginalSelectGiftSelections(stored);
    expect(list).toEqual([
      {
        selectionId: "sel-1",
        offerId: "offer-choice",
        productHandle: "gift-cap",
        id: "g9",
        title: "كاب هدية",
        selectedColor: "beige",
        selectedSize: "M",
        image: "https://img/beige.png",
      },
    ]);
  });

  it("skips lines without a selection id and de-duplicates by selection id", () => {
    const stored = [
      { productId: "g9", productHandle: "gift-cap", giftSelectionId: "sel-1", selectedColor: "beige", isCustomerChoiceGiftSelection: true },
      { productId: "g9", productHandle: "gift-cap", giftSelectionId: "sel-1", selectedColor: "black", isCustomerChoiceGiftSelection: true },
      { productId: "g8", productHandle: "gift-mug", selectedColor: "white", isCustomerChoiceGiftSelection: true },
    ];
    const list = buildOriginalSelectGiftSelections(stored);
    expect(list.map((g) => g.selectionId)).toEqual(["sel-1"]);
    expect(list[0].selectedColor).toBe("beige");
  });

  it("returns empty for orders without chosen gifts", () => {
    expect(buildOriginalSelectGiftSelections([{ productId: "p1", quantity: 1 }])).toEqual([]);
    expect(buildOriginalSelectGiftSelections(null)).toEqual([]);
  });
});

describe("validateCustomerEdit", () => {
  const order = {
    "Billing Name": "مريم أحمد",
    Phone: "01012345678",
    "Shipping Phone": "01012345678",
    Email: "mariam@example.com",
    "Shipping Address1": "15 شارع 9، المعادي",
    "Shipping Address2": "الدور الثالث",
    "Shipping City": "المعادي",
    "Shipping Province": "القاهرة",
  };

  it("reads the current customer from the order", () => {
    expect(currentCustomer(order)).toEqual({
      name: "مريم أحمد",
      phone: "01012345678",
      alternatePhone: "",
      email: "mariam@example.com",
      address1: "15 شارع 9، المعادي",
      address2: "الدور الثالث",
      city: "المعادي",
      province: "القاهرة",
    });
  });

  it("returns an empty patch when nothing changed", () => {
    const result = validateCustomerEdit(order, currentCustomer(order));
    expect(result.error).toBeUndefined();
    expect(result.patch).toEqual({});
    expect(result.changes).toEqual([]);
  });

  it("patches only the fields that changed and writes the phone in both fields", () => {
    const result = validateCustomerEdit(order, {
      ...currentCustomer(order),
      phone: "+20 101 234 5679",
      city: "المعادي الجديدة",
    });
    expect(result.error).toBeUndefined();
    expect(result.patch).toEqual({
      Phone: "01012345679",
      "Shipping Phone": "01012345679",
      "Shipping City": "المعادي الجديدة",
    });
    expect(result.changes.map((c) => c.field)).toEqual(["Phone", "Shipping City"]);
    expect(result.effective.phone).toBe("01012345679");
  });

  it("accepts a new governorate from the shipping list and rejects an unknown one", () => {
    const ok = validateCustomerEdit(order, { province: "الجيزة" });
    expect(ok.patch["Shipping Province"]).toBe("الجيزة");

    const bad = validateCustomerEdit(order, { province: "محافظة غير معروفة" });
    expect(bad.error).toBe("invalid_customer_governorate");
  });

  it("rejects an invalid phone and an invalid email", () => {
    expect(validateCustomerEdit(order, { phone: "0101234" }).error).toBe("invalid_customer_phone");
    expect(validateCustomerEdit(order, { email: "not-an-email" }).error).toBe("invalid_customer_email");
  });

  it("keeps required customer fields non-empty", () => {
    expect(validateCustomerEdit(order, { name: "  " }).error).toBe("invalid_customer_name");
    expect(validateCustomerEdit(order, { address1: "" }).error).toBe("invalid_customer_address");
    expect(validateCustomerEdit(order, { city: "" }).error).toBe("invalid_customer_city");
  });

  it("allows clearing the optional fields", () => {
    const withAlternate = { ...order, "Alternate Phone": "01555555555" };
    const result = validateCustomerEdit(withAlternate, { alternatePhone: "", email: "" });
    expect(result.error).toBeUndefined();
    expect(result.patch).toEqual({ "Alternate Phone": "", Email: "" });
  });

  it("does not validate a stored value the staff left untouched", () => {
    const legacy = { ...order, Phone: "12345", Email: "legacy-at-example" };
    const result = validateCustomerEdit(legacy, currentCustomer(legacy));
    expect(result.error).toBeUndefined();
    expect(result.patch).toEqual({});
  });
});
