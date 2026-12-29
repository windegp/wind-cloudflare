// حالة الطلب في صفحة الحساب لازم تقرا نفس الحقل اللي الأدمن بيكتبه.
// الأدمن بيكتب «تم الشحن» في `Fulfillment Status` (adminWrites.js)، والصفحة
// كانت بتقرا `Financial Status` لوحده فماكانتش بتشوف أي تغيير في التجهيز.
import { describe, expect, it } from "vitest";
import { orderStatusKey } from "@/lib/orderTracking";
import { mapOrderRowForHide } from "@/lib/accountOrders";
import { completedSteps, statusView } from "@/app/account/accountOrdersView";

const base = {
  "Order Number": 1888,
  Phone: "+201055351494",
  "Created at": "2026-12-29 11:00:00",
  Total: 900,
  Currency: "EGP",
  "Payment Method": "cod",
  lineItems: [{ productTitle: "حقيبة", quantity: 1, price: 900 }],
};

describe("orderStatusKey", () => {
  it("التجهيز بيسبق الحالة المالية", () => {
    expect(orderStatusKey({ ...base, "Financial Status": "pending", "Fulfillment Status": "shipped" })).toBe("shipped");
    expect(orderStatusKey({ ...base, "Financial Status": "pending", "Fulfillment Status": "prepared" })).toBe("prepared");
    expect(orderStatusKey({ ...base, "Financial Status": "paid", "Fulfillment Status": "delivered" })).toBe("delivered");
  });

  it("قيم شوبيفاي القديمة بتتطبّع", () => {
    expect(orderStatusKey({ ...base, "Fulfillment Status": "fulfilled" })).toBe("shipped");
    expect(orderStatusKey({ ...base, "Fulfillment Status": "partial" })).toBe("prepared");
  });

  it("«لم يتم التجهيز» أو غياب الحقل بيرجع للحالة المالية", () => {
    expect(orderStatusKey({ ...base, "Financial Status": "pending", "Fulfillment Status": "unfulfilled" })).toBe("pending");
    expect(orderStatusKey({ ...base, "Financial Status": "paid" })).toBe("paid");
  });

  it("حالة غير معروفة ما بتضيّعش الحالة المالية", () => {
    expect(orderStatusKey({ ...base, "Financial Status": "pending", "Fulfillment Status": "whatever" })).toBe("pending");
  });
});

describe("صف صفحة الحساب", () => {
  it("«تم الشحن» من الأدمن بتوصل للصف", async () => {
    const row = { id: "WIND-1", data: { ...base, "Financial Status": "pending", "Fulfillment Status": "shipped" } };
    const mapped = await mapOrderRowForHide(row, 0);
    expect(mapped.status).toBe("shipped");
    expect(mapped.masked).toBe(false);
    expect(statusView(mapped).label).toBe("تم الشحن");
    expect(completedSteps(mapped)).toBe(3);
  });

  it("«تم التسليم» بتكمل الشريط", async () => {
    const row = { id: "WIND-2", data: { ...base, "Financial Status": "paid", "Fulfillment Status": "delivered" } };
    const mapped = await mapOrderRowForHide(row, 0);
    expect(statusView(mapped).label).toBe("تم التسليم");
    expect(completedSteps(mapped)).toBe(4);
  });

  it("الطلب المعتّم يفضل بلا حالة زي ما هو", async () => {
    const row = { id: "WIND-3", data: { ...base, "Financial Status": "paid", "Fulfillment Status": "shipped" } };
    const mapped = await mapOrderRowForHide(row, Date.parse("2027-01-01T00:00:00Z"));
    expect(mapped.masked).toBe(true);
    expect(mapped.status).toBe("");
  });
});
