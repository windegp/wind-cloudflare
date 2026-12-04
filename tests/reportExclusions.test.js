// Test orders stay visible in the orders list, but they must never count in a
// report, a total or an export. One predicate decides that everywhere.
import { describe, expect, it } from "vitest";
import { isTestOrder } from "@/lib/analytics-helpers";

describe("isTestOrder", () => {
  it("is true only for the boolean flag the checkout writes", () => {
    expect(isTestOrder({ isTest: true })).toBe(true);
    expect(isTestOrder({ isTest: false })).toBe(false);
    expect(isTestOrder({ isTest: "true" })).toBe(false);
    expect(isTestOrder({ isTest: 1 })).toBe(false);
    expect(isTestOrder({})).toBe(false);
    expect(isTestOrder(null)).toBe(false);
    expect(isTestOrder(undefined)).toBe(false);
  });

  it("leaves ordinary orders alone", () => {
    expect(isTestOrder({ Name: "#1041", Total: 950, "Financial Status": "pending" })).toBe(false);
  });
});
