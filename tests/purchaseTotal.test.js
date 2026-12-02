import { expect, it } from "vitest";
import { resolvePurchaseTotal } from "@/lib/purchaseTotal";

it("server total present wins over saved total", () => {
  expect(resolvePurchaseTotal(1250, 900)).toBe(1250);
});

it("missing server total falls back to saved total", () => {
  expect(resolvePurchaseTotal(null, 900)).toBe(900);
  expect(resolvePurchaseTotal(undefined, 900)).toBe(900);
});

it("real zero total is accepted as 0", () => {
  expect(resolvePurchaseTotal(0, 900)).toBe(0);
  expect(resolvePurchaseTotal(null, 0)).toBe(0);
});

it("null resolves to undefined", () => {
  expect(resolvePurchaseTotal(null, null)).toBe(undefined);
  expect(resolvePurchaseTotal(null, undefined)).toBe(undefined);
  expect(resolvePurchaseTotal(undefined, undefined)).toBe(undefined);
});

it("empty string resolves to undefined, never coerces to 0", () => {
  expect(resolvePurchaseTotal("", "")).toBe(undefined);
  expect(resolvePurchaseTotal(null, "")).toBe(undefined);
});

it("empty-string server total still falls back to a saved total", () => {
  expect(resolvePurchaseTotal("", 900)).toBe(900);
});

it("NaN resolves to undefined", () => {
  expect(resolvePurchaseTotal(NaN, 900)).toBe(900);
  expect(resolvePurchaseTotal(NaN, NaN)).toBe(undefined);
});

it("numeric strings are rejected, never coerced", () => {
  expect(resolvePurchaseTotal("1250", 900)).toBe(900);
  expect(resolvePurchaseTotal("1250", "900")).toBe(undefined);
});
