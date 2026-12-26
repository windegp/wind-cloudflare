// دفعة كارت متأخرة على طلب COD: القرار لكل صف، والكتابة مرة واحدة بشرط النسخة،
// والإشعار لا يُفشل التسجيل، ولا عدّادات ولا ملف عميل.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendNewOrderNotification: vi.fn() }));
vi.mock("@/lib/fcmAdmin", () => ({ sendNewOrderNotification: mocks.sendNewOrderNotification }));

import { applyLateCardPayment, decideLatePayment, LATE_PAYMENT, PAYMENT_REVIEW } from "@/lib/lateCardPayment";

const ORDER_ID = "WIND-D-11111111-2222-4333-8444-555555555555";
const TX = "TX-000000000001";
const baseOrder = (over = {}) => ({
  "Order Number": 1900, Total: 1250, Currency: "EGP",
  "Financial Status": "pending", "Payment Method": "cod", ...over,
});

class FakeStore {
  constructor(docs = {}) { this.docs = new Map(); this.counter = 0; this.commits = []; this.failNextCommit = 0;
    for (const [k, v] of Object.entries(docs)) this.write(k, v); }
  write(path, data) { this.counter += 1; this.docs.set(path, { data: { ...data }, version: `v${this.counter}` }); }
  async get(collection, id) { const row = this.docs.get(`${collection}/${id}`); return row ? { id, version: row.version, data: { ...row.data } } : null; }
  async commit(writes) {
    if (this.failNextCommit > 0) { this.failNextCommit -= 1; throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" }); }
    for (const w of writes) {
      const row = this.docs.get(`${w.collection}/${w.id}`);
      if (w.create && row) throw Object.assign(new Error("exists"), { code: "ORDER_WRITE_CONFLICT" });
      if (w.version && (!row || row.version !== w.version)) throw Object.assign(new Error("version"), { code: "ORDER_WRITE_CONFLICT" });
    }
    this.commits.push(writes);
    for (const w of writes) {
      const key = `${w.collection}/${w.id}`;
      const current = this.docs.get(key)?.data || {};
      this.write(key, w.merge ? { ...current, ...w.data } : { ...w.data });
    }
  }
}

beforeEach(() => { mocks.sendNewOrderNotification.mockReset(); mocks.sendNewOrderNotification.mockResolvedValue(undefined); });

describe("decideLatePayment", () => {
  it("applies a matching amount that has not shipped", () => {
    expect(decideLatePayment({ order: baseOrder(), transactionId: TX, amount: 1250, currency: "EGP" }))
      .toEqual({ outcome: "applied" });
  });

  it("flags a different amount or currency", () => {
    expect(decideLatePayment({ order: baseOrder(), transactionId: TX, amount: 1200, currency: "EGP" }).outcome).toBe("amount_mismatch");
    expect(decideLatePayment({ order: baseOrder(), transactionId: TX, amount: 1250, currency: "USD" }).outcome).toBe("amount_mismatch");
  });

  it("records but does not apply when the order shipped", () => {
    expect(decideLatePayment({ order: baseOrder({ "Fulfillment Status": "shipped" }), transactionId: TX, amount: 1250, currency: "EGP" }))
      .toEqual({ outcome: "shipped", reason: "order_shipped" });
  });

  it("refuses to change a closed or cancelled order", () => {
    expect(decideLatePayment({ order: baseOrder({ "Financial Status": "cancelled" }), transactionId: TX, amount: 1250, currency: "EGP" }).outcome).toBe("closed");
  });

  it("flags a second charge on an order already paid by card", () => {
    const order = baseOrder({ "Financial Status": "paid", "Payment Method": "card", "Payment Reference": "TX-OTHER" });
    expect(decideLatePayment({ order, transactionId: TX, amount: 1250, currency: "EGP" }))
      .toEqual({ outcome: "second_charge", reason: "second_successful_transaction" });
  });

  it("treats the same transaction again as a duplicate", () => {
    const order = baseOrder({ "Financial Status": "paid", "Payment Method": "card", "Payment Reference": TX });
    expect(decideLatePayment({ order, transactionId: TX, amount: 1250, currency: "EGP" })).toEqual({ outcome: "duplicate" });
    const marked = baseOrder({ [LATE_PAYMENT]: { transactionId: TX, applied: false } });
    expect(decideLatePayment({ order: marked, transactionId: TX, amount: 999, currency: "EGP" })).toEqual({ outcome: "duplicate" });
  });

  it("needs a transaction reference and an order", () => {
    expect(decideLatePayment({ order: baseOrder(), transactionId: "", amount: 1250, currency: "EGP" }).outcome).toBe("transaction_missing");
    expect(decideLatePayment({ order: null, transactionId: TX, amount: 1250, currency: "EGP" }).outcome).toBe("order_missing");
  });
});

describe("applyLateCardPayment", () => {
  it("marks the order paid once, without counters or customer writes", async () => {
    const store = new FakeStore({ [`Orders/${ORDER_ID}`]: baseOrder() });
    const result = await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store });
    expect(result).toEqual({ outcome: "applied" });
    const saved = (await store.get("Orders", ORDER_ID)).data;
    expect(saved["Financial Status"]).toBe("paid");
    expect(saved["Payment Method"]).toBe("card");
    expect(saved["Payment Reference"]).toBe(TX);
    expect(saved[LATE_PAYMENT]).toMatchObject({ transactionId: TX, applied: true });
    // كتابة واحدة على مستند الطلب وحده: لا عدّادات ولا ملف عميل ولا مهام.
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].map((w) => w.collection)).toEqual(["Orders"]);
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
  });

  it("records a mismatch as a review and leaves the status alone", async () => {
    const store = new FakeStore({ [`Orders/${ORDER_ID}`]: baseOrder() });
    const result = await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1000, currency: "EGP", store });
    expect(result).toEqual({ outcome: "amount_mismatch", reason: "amount_or_currency_mismatch" });
    const saved = (await store.get("Orders", ORDER_ID)).data;
    expect(saved["Financial Status"]).toBe("pending");
    expect(saved["Payment Reference"]).toBeUndefined();
    expect(saved[PAYMENT_REVIEW]).toMatchObject({ reason: "amount_or_currency_mismatch", transactionId: TX });
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
  });

  it("does nothing at all for a repeated delivery", async () => {
    const store = new FakeStore({ [`Orders/${ORDER_ID}`]: baseOrder({ "Payment Reference": TX, "Financial Status": "paid", "Payment Method": "card" }) });
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store })).toEqual({ outcome: "duplicate" });
    expect(store.commits).toHaveLength(0);
    expect(mocks.sendNewOrderNotification).not.toHaveBeenCalled();
  });

  it("survives a webhook landing during the transfer (version conflict)", async () => {
    const store = new FakeStore({ [`Orders/${ORDER_ID}`]: baseOrder() });
    store.failNextCommit = 1;
    const result = await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store });
    expect(result).toEqual({ outcome: "applied" });
    expect((await store.get("Orders", ORDER_ID)).data["Financial Status"]).toBe("paid");
    expect(store.commits).toHaveLength(1);
  });

  it("gives up without writing when conflicts never settle", async () => {
    const store = new FakeStore({ [`Orders/${ORDER_ID}`]: baseOrder() });
    store.failNextCommit = 99;
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "contention" });
    expect((await store.get("Orders", ORDER_ID)).data["Financial Status"]).toBe("pending");
    expect(mocks.sendNewOrderNotification).not.toHaveBeenCalled();
  });

  it("still records the payment when the admin notification fails", async () => {
    mocks.sendNewOrderNotification.mockRejectedValue(new Error("fcm down"));
    const store = new FakeStore({ [`Orders/${ORDER_ID}`]: baseOrder() });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "applied" });
    expect((await store.get("Orders", ORDER_ID)).data["Financial Status"]).toBe("paid");
    errorSpy.mockRestore();
  });

  it("notifies for a deleted order without writing anything", async () => {
    const store = new FakeStore({});
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "order_missing", reason: "order_deleted" });
    expect(store.commits).toHaveLength(0);
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
  });

  it("rejects a foreign order id", async () => {
    expect(await applyLateCardPayment({ orderId: "not-an-order", transactionId: TX, amount: 1, currency: "EGP", store: new FakeStore({}) }))
      .toEqual({ outcome: "invalid_order" });
  });
});
