import { describe, expect, it } from "vitest";
import { isAvailable, selectRecommendations } from "@/lib/orderEmailExtras";

// منتج بنفس شكل مستند المنتج الحقيقي: variants[].inventoryStatus هو مصدر
// القرار في المتجر (inventoryHelpers.getVariantBehavior).
const P = (id, extra = {}) => ({
  id, title: id, price: 100, status: "active",
  variants: [{ variantId: `var_${id}`, inventoryStatus: "IN_STOCK" }],
  ...extra,
});
const withStatus = (status) => [{ variantId: `var_${status}`, inventoryStatus: status }];

describe("selectRecommendations", () => {
  it("prefers chosen, excludes ordered and out-of-stock", () => {
    const r = selectRecommendations([P("a", { showInOrderEmail: true }), P("b", { showInOrderEmail: true }), P("c", { showInOrderEmail: true, variants: withStatus("OUT_OF_STOCK") })], [{ id: "a" }]);
    expect(r.map(p => p.id)).toEqual(["b"]);
  });
  it("falls back to 6 same-category first, never ordered", () => {
    const products = [P("o", { category: "x" }), ...Array.from({ length: 4 }, (_, i) => P("x" + i, { category: "x" })), ...Array.from({ length: 4 }, (_, i) => P("y" + i, { category: "y" }))];
    const r = selectRecommendations(products, [{ id: "o", category: "x" }], { random: () => 0.5 });
    expect(r).toHaveLength(6); expect(r.map(p => p.id)).not.toContain("o");
    expect(r.slice(0, 4).every(p => p.category === "x")).toBe(true);
  });
  it("recovers ordered category from the pool when line items lack it", () => {
    const products = [P("o", { category: "x" }), ...Array.from({ length: 4 }, (_, i) => P("x" + i, { category: "x" })), ...Array.from({ length: 4 }, (_, i) => P("y" + i, { category: "y" }))];
    const r = selectRecommendations(products, [{ productId: "o" }], { random: () => 0.5 });
    expect(r).toHaveLength(6); expect(r.map(p => p.id)).not.toContain("o");
    expect(r.slice(0, 4).every(p => p.category === "x")).toBe(true);
  });
});

describe("isAvailable uses the storefront's own availability rules", () => {
  it("needs at least one purchasable variant, not a numeric stock field", () => {
    // رقم مخزون كبير على المنتج لا يعني إن أي variant متاح.
    expect(isAvailable(P("p", { stock: 99, inventory_quantity: 99, variants: withStatus("OUT_OF_STOCK") }))).toBe(false);
    expect(isAvailable(P("p", { variants: withStatus("TEMP_DISABLED") }))).toBe(false);
    expect(isAvailable(P("p", { variants: withStatus("NEEDS_REVIEW") }))).toBe(false);
    expect(isAvailable(P("p", { variants: [{ inventoryStatus: "OUT_OF_STOCK" }, { inventoryStatus: "LOW_STOCK" }] }))).toBe(true);
    expect(isAvailable(P("p", { variants: [{ inventoryStatus: "PRE_ORDER" }] }))).toBe(true);
  });
  it("respects storefront visibility and listing hiding", () => {
    expect(isAvailable(P("p", { status: "draft" }))).toBe(false);
    expect(isAvailable(P("p", { status: "inactive" }))).toBe(false);
    expect(isAvailable(P("p", { status: "" }))).toBe(true);
    // منتج كل variants بتاعته SEASONAL = مخفي من القوائم.
    expect(isAvailable(P("p", { variants: withStatus("SEASONAL") }))).toBe(false);
  });
  it("falls back to the product page's legacy rule for products without variants", () => {
    expect(isAvailable({ id: "legacy", status: "active", quantity: 3 })).toBe(true);
    expect(isAvailable({ id: "legacy", status: "active", quantity: 0, sellOutOfStock: "Yes" })).toBe(true);
    expect(isAvailable({ id: "legacy", status: "active", quantity: 0 })).toBe(false);
  });
  it("keeps unavailable products out of the recommendations pool", () => {
    const products = [P("ok"), P("soldout", { variants: withStatus("OUT_OF_STOCK") }), P("archived", { status: "archived" })];
    const r = selectRecommendations(products, [], { random: () => 0.5 });
    expect(r.map(p => p.id)).toEqual(["ok"]);
  });
});
