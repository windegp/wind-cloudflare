// اختبارات قراءة طلبات الحساب: مطابقة الهاتف، نافذة الستة أشهر، تعتيم ما سبق
// إنشاء الحساب، الترتيب، الحدّ الأقصى، وأن الحقول الراجعة للعرض فقط.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import {
  ACCOUNT_ORDERS_LIMIT,
  ACCOUNT_ORDERS_WINDOW_DAYS,
  accountOrdersWindowStart,
  listAccountOrders,
  parseOrderTime,
  readAccountCreatedAt,
} from "@/lib/accountOrders";

const PHONE = "01026628476";
const SINCE = "2026-12-20T10:00:00.000Z";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");

function makeStore(rows, customer = null) {
  return {
    query: vi.fn(async () => rows),
    get: vi.fn(async () => customer),
  };
}

const row = (id, createdAt, extra = {}) => ({
  id,
  data: { "Created at": createdAt, "Financial Status": "paid", Total: 100, Currency: "EGP", "Order Number": 1852, ...extra },
});

describe("parseOrderTime", () => {
  it("accepts both the Cairo timestamp format and ISO", () => {
    expect(parseOrderTime("2026-12-20 10:00:00")).toBe(Date.parse("2026-12-20T10:00:00"));
    expect(parseOrderTime("2026-12-20T10:00:00.000Z")).toBe(Date.parse("2026-12-20T10:00:00.000Z"));
  });

  it("returns null for empty or unparseable values", () => {
    expect(parseOrderTime("")).toBeNull();
    expect(parseOrderTime(null)).toBeNull();
    expect(parseOrderTime("not a date")).toBeNull();
  });
});

describe("readAccountCreatedAt", () => {
  it("returns the stored value for the phone document", async () => {
    const store = makeStore([], { data: { accountCreatedAt: SINCE } });
    expect(await readAccountCreatedAt(PHONE, { store })).toBe(SINCE);
    expect(store.get).toHaveBeenCalledWith("Customers", PHONE);
  });

  it("returns null when the customer document or the field is missing", async () => {
    expect(await readAccountCreatedAt(PHONE, { store: makeStore([], null) })).toBeNull();
    expect(await readAccountCreatedAt(PHONE, { store: makeStore([], { data: {} }) })).toBeNull();
    expect(await readAccountCreatedAt("", { store: makeStore([], null) })).toBeNull();
  });
});

describe("نافذة الستة أشهر", () => {
  it("١٨٢ يومًا، وتُحسب من الآن", () => {
    expect(ACCOUNT_ORDERS_WINDOW_DAYS).toBe(182);
    expect(accountOrdersWindowStart(NOW)).toBe(NOW - 182 * 24 * 60 * 60 * 1000);
  });
});

describe("listAccountOrders", () => {
  it("returns nothing without a phone", async () => {
    const store = makeStore([row("WIND-1", "2026-12-21 10:00:00")]);
    expect(await listAccountOrders({ phone: "", accountCreatedAt: SINCE, now: NOW, store })).toEqual([]);
    expect(store.query).not.toHaveBeenCalled();
  });

  it("queries Orders by phone only, with no orderBy that would need a composite index", async () => {
    const store = makeStore([]);
    await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(store.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: PHONE }],
      limit: 100,
    });
  });

  it("keeps only the last six months, newest first", async () => {
    const store = makeStore([
      row("TOO-OLD", "2026-01-05 09:00:00"), // خارج النافذة
      row("A", "2026-12-21 09:00:00"),
      row("B", "2026-12-22 09:00:00"),
    ]);
    const orders = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(orders.map((o) => o.id)).toEqual(["B", "A"]);
  });

  it("يعتّم الطلب الأسبق من إنشاء الحساب: بلا رقم وبلا حالة", async () => {
    const store = makeStore([
      row("BEFORE", "2026-12-19 09:00:00", { "Order Number": 1500 }),
      row("AFTER", "2026-12-21 09:00:00", { "Order Number": 1852 }),
    ]);
    const orders = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    const before = orders.find((o) => o.id === "BEFORE");
    const after = orders.find((o) => o.id === "AFTER");
    expect(before.masked).toBe(true);
    expect(before.orderNumber).toBeNull();
    expect(before.status).toBe("");
    expect(before.total).toBe(100); // الإجمالي يبقى: لا يعرّف أحدًا
    expect(after.masked).toBe(false);
    expect(after.orderNumber).toBe(1852);
    expect(after.status).toBe("paid");
  });

  it("بلا تاريخ إنشاء حساب لا يُعتَّم شيء، والنافذة وحدها تحكم", async () => {
    const store = makeStore([row("A", "2026-12-21 09:00:00")]);
    const orders = await listAccountOrders({ phone: PHONE, accountCreatedAt: null, now: NOW, store });
    expect(orders).toHaveLength(1);
    expect(orders[0].masked).toBe(false);
    expect(orders[0].orderNumber).toBe(1852);
  });

  it("caps the list at the limit and returns display fields only", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`W${i}`, `2026-12-21 09:00:${String(i).padStart(2, "0")}`, {
      Email: "someone@example.com",
      Phone: PHONE,
      "Shipping Address1": "شارع ما",
    }));
    const orders = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(rows) });
    expect(orders).toHaveLength(ACCOUNT_ORDERS_LIMIT);
    for (const order of orders) {
      expect(Object.keys(order).sort()).toEqual(["createdAtMs", "currency", "id", "masked", "orderNumber", "status", "total"]);
      expect(JSON.stringify(order)).not.toContain("someone@example.com");
      expect(JSON.stringify(order)).not.toContain("شارع ما");
    }
  });

  it("skips rows with an unusable creation time", async () => {
    const store = makeStore([row("BAD", ""), row("OK", "2026-12-21 09:00:00")]);
    const orders = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(orders.map((o) => o.id)).toEqual(["OK"]);
  });
});
