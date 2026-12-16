import { describe, expect, it } from "vitest";
import { customerHasOrders, splitDeletableCustomers } from "@/lib/subscriberDelete";

describe("customerHasOrders", () => {
  it("treats the customer's order counter as orders", () => {
    expect(customerHasOrders({ "Total Orders": 2 }, [])).toBe(true);
    expect(customerHasOrders({ "Total Orders": "1" }, [])).toBe(true);
  });
  it("treats any real order document as orders", () => {
    expect(customerHasOrders({ "Total Orders": 0 }, [{ id: "WIND-1001" }])).toBe(true);
    expect(customerHasOrders(null, [{ id: "WIND-1001" }])).toBe(true);
  });
  it("is false for a customer with no counter and no orders", () => {
    expect(customerHasOrders({ "Total Orders": 0 }, [])).toBe(false);
    expect(customerHasOrders({}, [])).toBe(false);
    expect(customerHasOrders(null, [])).toBe(false);
  });
});

describe("splitDeletableCustomers", () => {
  it("deletes only customers without orders and reports the rest", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "no-orders", customer: { "Total Orders": 0 }, orders: [] },
      { id: "has-counter", customer: { "Total Orders": 3 }, orders: [] },
      { id: "has-order-doc", customer: { "Total Orders": 0 }, orders: [{ id: "WIND-1" }] },
    ]);
    expect(deletable).toEqual(["no-orders"]);
    expect(skipped).toEqual([
      { id: "has-counter", reason: "has_orders" },
      { id: "has-order-doc", reason: "has_orders" },
    ]);
  });

  it("skips a customer whose orders could not be read instead of deleting blind", () => {
    const { deletable, skipped } = splitDeletableCustomers([
      { id: "unknown", customer: { "Total Orders": 0 }, orders: [], ordersUnavailable: true },
      { id: "clean", customer: { "Total Orders": 0 }, orders: [] },
    ]);
    expect(deletable).toEqual(["clean"]);
    expect(skipped).toEqual([{ id: "unknown", reason: "orders_unknown" }]);
  });

  it("keeps today's behaviour when nobody has orders", () => {
    const entries = [
      { id: "a", customer: { "Total Orders": 0 }, orders: [] },
      { id: "b", customer: {}, orders: [] },
    ];
    const { deletable, skipped } = splitDeletableCustomers(entries);
    expect(deletable).toEqual(["a", "b"]);
    expect(skipped).toEqual([]);
  });

  it("ignores entries without an id", () => {
    expect(splitDeletableCustomers([{ customer: {}, orders: [] }])).toEqual({ deletable: [], skipped: [] });
    expect(splitDeletableCustomers()).toEqual({ deletable: [], skipped: [] });
  });
});
