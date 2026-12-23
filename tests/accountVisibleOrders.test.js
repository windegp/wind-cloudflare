// صفحة حساب العميل لا تعرض إلا طلبات حقيقية: لا سلة متروكة، ولا مسودة محوَّلة،
// ولا حالة تُترجم إلى «غير محدد». ونفس التصنيف الواحد (`orderKind`) يحكم
// تتبّع الطلب أيضًا.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { isCustomerVisibleOrder, listAccountOrders } from "@/lib/accountOrders";
import { isTrackableOrder } from "@/lib/orderTracking";
import { STATUS_LABELS } from "@/app/account/accountFormat";

const PHONE = "01026628476";
const ACCOUNT_AT = "2026-01-01T00:00:00.000Z";

const row = (id, data) => ({ id, data: { Currency: "EGP", Phone: PHONE, ...data } });

const codOrder = () => row("WIND-D-cod", { "Created at": "2026-12-21 11:00:00", "Financial Status": "pending", "Order Number": 1866, Total: 900 });
const cardPending = () => row("WIND-D-card", { "Created at": "2026-12-21 12:00:00", "Financial Status": "pending_payment", "Payment Method": "card", "Order Number": 1867, Total: 1660 });
const abandonedDraft = () => row("WIND-A-1", { "Created at": "2026-12-21 13:00:00", "Financial Status": "abandoned", Name: "WIND-A-1", attemptOrderId: "WIND-D-1", Total: 500 });
const convertedDraft = () => row("WIND-A-2", { "Created at": "2026-12-21 14:00:00", "Financial Status": "converted", Name: "WIND-A-2", attemptOrderId: "WIND-D-2", Total: 700 });

const store = (rows) => ({ query: vi.fn(async () => rows), get: vi.fn(async () => null) });
const read = (rows) => listAccountOrders({ phone: PHONE, accountCreatedAt: ACCOUNT_AT, accountDateMs: Date.parse(ACCOUNT_AT), store: store(rows) });

describe("طلبات صفحة الحساب", () => {
  it("السلة المتروكة لا تظهر", async () => {
    const { orders } = await read([abandonedDraft(), codOrder()]);
    expect(orders.map((o) => o.id)).toEqual(["WIND-D-cod"]);
  });

  it("المسودة المحوَّلة لا تظهر", async () => {
    const { orders } = await read([convertedDraft(), codOrder()]);
    expect(orders.map((o) => o.id)).toEqual(["WIND-D-cod"]);
  });

  it("طلب COD الحقيقي يظهر، وطلب البطاقة المنتظر للدفع يظهر", async () => {
    const { orders } = await read([abandonedDraft(), codOrder(), cardPending()]);
    expect(orders.map((o) => o.id)).toEqual(["WIND-D-card", "WIND-D-cod"]);
  });

  it("كل حالة معروضة لها تسمية: لا «غير محدد» ناتجة عن مسودة", async () => {
    const { orders } = await read([abandonedDraft(), convertedDraft(), codOrder(), cardPending()]);
    for (const order of orders) {
      expect(Object.keys(STATUS_LABELS)).toContain(order.status);
      expect(STATUS_LABELS[order.status]).toBeTruthy();
    }
  });

  it("مسار القراءة الاحتياطي (فشل الاستعلام المرتّب) يستبعد المسودات أيضًا", async () => {
    const failing = {
      query: vi.fn(async (collection, options) => {
        if (options?.orderBy) throw Object.assign(new Error("no index"), { code: "INVALID_ORDER_QUERY" });
        return [abandonedDraft(), convertedDraft(), codOrder()];
      }),
      get: vi.fn(async () => null),
    };
    const { orders, fallback } = await listAccountOrders({ phone: PHONE, accountCreatedAt: ACCOUNT_AT, accountDateMs: Date.parse(ACCOUNT_AT), store: failing });
    expect(fallback).toBe(true);
    expect(orders.map((o) => o.id)).toEqual(["WIND-D-cod"]);
  });

  it("isCustomerVisibleOrder: طلب حقيقي فقط", () => {
    expect(isCustomerVisibleOrder(codOrder())).toBe(true);
    expect(isCustomerVisibleOrder(cardPending())).toBe(true);
    expect(isCustomerVisibleOrder(abandonedDraft())).toBe(false);
    expect(isCustomerVisibleOrder(convertedDraft())).toBe(false);
    expect(isCustomerVisibleOrder(row("x", { "Financial Status": "deleted" }))).toBe(false);
  });
});

describe("تتبّع الطلب", () => {
  it("يرفض المسودة والمحوَّلة والمحذوف، ويقبل الطلب الحقيقي بما فيه المنتظر للدفع", () => {
    expect(isTrackableOrder(codOrder().data)).toBe(true);
    expect(isTrackableOrder(cardPending().data)).toBe(true);
    expect(isTrackableOrder(abandonedDraft().data)).toBe(false);
    expect(isTrackableOrder(convertedDraft().data)).toBe(false);
    expect(isTrackableOrder({ "Financial Status": "deleted" })).toBe(false);
    expect(isTrackableOrder({ "Financial Status": "" })).toBe(false);
    // علامة مسودة بلا حالة مسودة صريحة: ليست طلبًا.
    expect(isTrackableOrder({ Name: "WIND-A-9", "Financial Status": "pending" })).toBe(false);
  });
});
