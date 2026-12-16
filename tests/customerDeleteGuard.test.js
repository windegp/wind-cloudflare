import { describe, expect, it } from "vitest";
import {
  abandonedCartOrders,
  customerHasOrders,
  isAbandonedCartOrder,
  realOrders,
  splitDeletableCustomers,
} from "@/lib/subscriberDelete";

// أشكال حقيقية من الكود:
// - مسودة الشيك آوت: src/app/checkout/page.js تكتب {"Financial Status": "abandoned"}
//   والاسم WIND-xxxxx (مش DRAFT-)، والمفتاح في Orders هو نفس الاسم.
// - طلب حقيقي من السيرفر: src/lib/durableCheckout.js يكتب Name: orderId و
//   "Financial Status": "pending" أو "pending_payment" (بطاقة).
const abandonedDraft = (id = "WIND-12345-AB") => ({
  id,
  Name: id,
  "Financial Status": "abandoned",
  Email: "a@example.com",
  Total: 500,
});
const cardOrder = { id: "8f0d2c1e-1111-2222-3333-444455556666", Name: "8f0d2c1e-1111-2222-3333-444455556666", "Financial Status": "pending_payment", "Order Number": 1901, Total: 900 };
const codOrder = { id: "8f0d2c1e-aaaa-bbbb-cccc-ddddeeeeffff", Name: "8f0d2c1e-aaaa-bbbb-cccc-ddddeeeeffff", "Financial Status": "pending", "Order Number": 1902, Total: 700 };

describe("isAbandonedCartOrder", () => {
  it("recognises a checkout draft by its abandoned status", () => {
    expect(isAbandonedCartOrder(abandonedDraft())).toBe(true);
    expect(isAbandonedCartOrder({ ...abandonedDraft(), "Financial Status": "ABANDONED" })).toBe(true);
  });
  it("recognises legacy DRAFT- documents by id or name", () => {
    expect(isAbandonedCartOrder({ id: "DRAFT-a@example.com" })).toBe(true);
    expect(isAbandonedCartOrder({ id: "x1", Name: "DRAFT-01012345678" })).toBe(true);
  });
  it("treats a real order as real, including a card order awaiting payment", () => {
    expect(isAbandonedCartOrder(cardOrder)).toBe(false);
    expect(isAbandonedCartOrder(codOrder)).toBe(false);
    expect(isAbandonedCartOrder({ id: "o1" })).toBe(false);
    expect(isAbandonedCartOrder(null)).toBe(false);
  });
});

describe("customerHasOrders", () => {
  it("does not count an abandoned cart draft as an order", () => {
    expect(customerHasOrders({ "Total Orders": 0 }, [abandonedDraft()])).toBe(false);
    expect(customerHasOrders({}, [abandonedDraft("WIND-1-AA"), abandonedDraft("WIND-2-BB")])).toBe(false);
  });
  it("counts any real order, even next to a draft", () => {
    expect(customerHasOrders({}, [abandonedDraft(), codOrder])).toBe(true);
    expect(customerHasOrders({}, [cardOrder])).toBe(true);
  });
  it("still trusts the customer's own order counter", () => {
    expect(customerHasOrders({ "Total Orders": 2 }, [])).toBe(true);
    expect(customerHasOrders({ "Total Orders": "1" }, [abandonedDraft()])).toBe(true);
  });
});

describe("realOrders / abandonedCartOrders", () => {
  it("splits the two kinds", () => {
    const rows = [abandonedDraft(), codOrder, abandonedDraft("WIND-9-ZZ")];
    expect(realOrders(rows)).toEqual([codOrder]);
    expect(abandonedCartOrders(rows).map((o) => o.id)).toEqual(["WIND-12345-AB", "WIND-9-ZZ"]);
    expect(realOrders(null)).toEqual([]);
    expect(abandonedCartOrders()).toEqual([]);
  });
});

describe("splitDeletableCustomers", () => {
  it("deletes a customer who only has an abandoned cart draft", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "draft-only", customer: { "Total Orders": 0 }, orders: [abandonedDraft()] },
    ]);
    expect(deletable).toEqual(["draft-only"]);
    expect(skipped).toEqual([]);
  });

  it("skips a customer with a real order even when a draft is also there", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "draft-only", customer: { "Total Orders": 0 }, orders: [abandonedDraft()] },
      { id: "real-order", customer: { "Total Orders": 1 }, orders: [abandonedDraft(), codOrder] },
      { id: "card-order", customer: {}, orders: [cardOrder] },
    ]);
    expect(deletable).toEqual(["draft-only"]);
    expect(skipped).toEqual([
      { id: "real-order", reason: "has_orders" },
      { id: "card-order", reason: "has_orders" },
    ]);
  });

  it("skips a customer whose order lookup hit the page cap (rows unseen)", () => {
    // 50 مسودة ظاهرة وطلب حقيقي بعد السقف: مانقررش من الناقص.
    const visibleDrafts = Array.from({ length: 50 }, (_, i) => abandonedDraft(`WIND-${i}-AA`));
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "capped", customer: { "Total Orders": 0 }, orders: visibleDrafts, ordersTruncated: true },
      { id: "under-cap", customer: { "Total Orders": 0 }, orders: [abandonedDraft()] },
    ]);
    expect(deletable).toEqual(["under-cap"]);
    expect(skipped).toEqual([{ id: "capped", reason: "orders_unknown" }]);
  });

  it("decides normally when the lookup fits under the cap", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "fits", customer: { "Total Orders": 0 }, orders: [abandonedDraft()], ordersTruncated: false },
      { id: "fits-real", customer: {}, orders: [codOrder], ordersTruncated: false },
    ]);
    expect(deletable).toEqual(["fits"]);
    expect(skipped).toEqual([{ id: "fits-real", reason: "has_orders" }]);
  });

  it("skips a customer whose orders could not be read instead of deleting blind", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "unknown", customer: { "Total Orders": 0 }, orders: [], ordersUnavailable: true },
      { id: "clean", customer: { "Total Orders": 0 }, orders: [] },
    ]);
    expect(deletable).toEqual(["clean"]);
    expect(skipped).toEqual([{ id: "unknown", reason: "orders_unknown" }]);
  });

  it("keeps today's behaviour for customers with nothing at all", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "a", customer: { "Total Orders": 0 }, orders: [] },
      { id: "b", customer: {}, orders: [] },
    ]);
    expect(deletable).toEqual(["a", "b"]);
    expect(skipped).toEqual([]);
  });

  it("ignores entries without an id", () => {
    expect(splitDeletableCustomers([{ customer: {}, orders: [] }])).toEqual({ deletable: [], skipped: [] });
    expect(splitDeletableCustomers()).toEqual({ deletable: [], skipped: [] });
  });
});
