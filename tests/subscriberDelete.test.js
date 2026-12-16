import { describe, expect, it } from "vitest";
import { hasOrderHistory, subscriberDeleteTargets } from "@/lib/subscriberDelete";

describe("subscriberDeleteTargets", () => {
  it("collects email and phone from customer and subscriber docs", () => {
    const t = subscriberDeleteTargets(
      "01012345678",
      { Email: "A@Example.com", Phone: "01012345678" },
      { email: "a@example.com", phone: "01098765432" },
    );
    expect(t.emails).toEqual(["a@example.com"]);
    expect(t.phones.sort()).toEqual(["01012345678", "01098765432"]);
  });

  it("handles footer subscriber keyed by email with no phone", () => {
    const t = subscriberDeleteTargets("a@example.com", { Email: "a@example.com" }, null);
    expect(t.emails).toEqual(["a@example.com"]);
    expect(t.phones).toEqual([]);
  });
});

describe("hasOrderHistory", () => {
  it("protects customers with orders", () => {
    expect(hasOrderHistory({ "Total Orders": 2 })).toBe(true);
    expect(hasOrderHistory({ "Total Orders": 0 })).toBe(false);
    expect(hasOrderHistory(null)).toBe(false);
  });
});
