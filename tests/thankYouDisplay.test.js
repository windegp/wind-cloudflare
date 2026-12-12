import { describe, expect, it } from "vitest";
import { knownPaymentMethod, parseDisplayRecord, mergeDisplayOrder, formatMoney } from "@/lib/thankYouDisplay";
import { orderDisplayLabel } from "@/lib/orderDisplayNumber";

describe("thank-you display helpers", () => {
  it("only labels known payment methods (no silent card default)", () => {
    expect(knownPaymentMethod("cod")).toBe("cod");
    expect(knownPaymentMethod("instapay")).toBe("instapay");
    expect(knownPaymentMethod("card")).toBe("card");
    expect(knownPaymentMethod(undefined)).toBeNull();
    expect(knownPaymentMethod("weird")).toBeNull();
  });
  it("accepts a display record only for the same order", () => {
    const raw = JSON.stringify({ orderId: "WIND-1", paymentMethod: "cod" });
    expect(parseDisplayRecord(raw, "WIND-1").paymentMethod).toBe("cod");
    expect(parseDisplayRecord(raw, "WIND-2")).toBeNull();
    expect(parseDisplayRecord("not json", "WIND-1")).toBeNull();
    expect(parseDisplayRecord(null, "WIND-1")).toBeNull();
  });
  it("keeps the verified receipt values and fills gaps from the display record", () => {
    const merged = mergeDisplayOrder({ orderId: "A", total: 500, paymentMethod: "card" }, { orderId: "A", total: 999, paymentMethod: "cod", shipping: 50 });
    expect(merged.total).toBe(500);
    expect(merged.paymentMethod).toBe("card");
    expect(merged.shipping).toBe(50);
    expect(mergeDisplayOrder(null, { orderId: "A" })).toEqual({ orderId: "A" });
    expect(mergeDisplayOrder({ orderId: "A" }, null)).toEqual({ orderId: "A" });
  });
  it("shows the sequential number saved with the display record", () => {
    // طلب كاش/إنستاباي مالوش إيصال موقّع، فالصفحة بتقرا سجل العرض.
    // من غيره كانت بتعرض معرّف المستند (#WIND-…) بدل رقم الطلب.
    const record = { orderId: "WIND-26570-8H", orderNumber: 1851, paymentMethod: "cod", total: 550 };
    const raw = JSON.stringify(record);
    const view = mergeDisplayOrder(null, parseDisplayRecord(raw, "WIND-26570-8H"));
    expect(orderDisplayLabel(view, "WIND-26570-8H")).toBe("#1851");
    const verified = mergeDisplayOrder({ orderId: "WIND-26570-8H", total: 550 }, record);
    expect(orderDisplayLabel(verified, "WIND-26570-8H")).toBe("#1851");
    const plain = mergeDisplayOrder(null, { orderId: "WIND-26570-8H", paymentMethod: "cod" });
    expect(orderDisplayLabel(plain, "WIND-26570-8H")).toBe("WIND-26570-8H");
  });

  it("formats money", () => {
    expect(formatMoney(1250)).toBe("1,250 ج.م");
    expect(formatMoney("x")).toBe("");
  });
});
