// ويب هوك كاشير لطلب صار COD: يُعالج في شبكة الأمان مرة واحدة، ولا مهام طلب
// ولا عدّادات، وإعادة الإرسال لا تُغيّر شيئًا.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendNewOrderNotification: vi.fn() }));
vi.mock("@/lib/fcmAdmin", () => ({ sendNewOrderNotification: mocks.sendNewOrderNotification }));

import { processPaymentReceipt, PAYMENT_RECEIPTS } from "@/lib/durablePayments";
import { CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { LATE_PAYMENT } from "@/lib/lateCardPayment";
import { paymentReviewBadge, latePaymentBadge } from "@/lib/latePaymentLabels";

const ORDER_ID = "WIND-D-11111111-2222-4333-8444-555555555555";
const RECEIPT_ID = "receipt-1";
const TX = "TX-000000000001";

class FakeStore {
  constructor(docs = {}) { this.docs = new Map(); this.counter = 0; this.commits = [];
    for (const [k, v] of Object.entries(docs)) this.write(k, v); }
  write(path, data) { this.counter += 1; this.docs.set(path, { data: { ...data }, version: `v${this.counter}` }); }
  async get(collection, id) { const row = this.docs.get(`${collection}/${id}`); return row ? { id, version: row.version, data: { ...row.data } } : null; }
  async commit(writes) {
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

const codAttempt = { paymentMethod: "cod", status: "confirmed", financials: { total: 1250, currency: "EGP" } };
const receipt = (event = {}) => ({
  schemaVersion: 1, state: "received",
  event: { transactionId: TX, orderId: ORDER_ID, status: "SUCCESS", amount: "1250", currency: "EGP",
    responseCode: "APPROVED", ...event },
});
const orderDoc = { "Order Number": 1900, Total: 1250, Currency: "EGP", "Financial Status": "pending", "Payment Method": "cod" };

function storeWith(receiptData = receipt()) {
  return new FakeStore({
    [`${PAYMENT_RECEIPTS}/${RECEIPT_ID}`]: receiptData,
    [`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`]: codAttempt,
    [`Orders/${ORDER_ID}`]: orderDoc,
  });
}

beforeEach(() => { mocks.sendNewOrderNotification.mockReset(); mocks.sendNewOrderNotification.mockResolvedValue(undefined); });

describe("processPaymentReceipt على طلب COD", () => {
  it("applies a late successful card payment and closes the receipt", async () => {
    const store = storeWith();
    const result = await processPaymentReceipt(RECEIPT_ID, { store });
    expect(result.state).toBe("late_payment_applied");
    const order = (await store.get("Orders", ORDER_ID)).data;
    expect(order["Financial Status"]).toBe("paid");
    expect(order["Payment Method"]).toBe("card");
    expect(order[LATE_PAYMENT]).toMatchObject({ transactionId: TX, applied: true });
    // لا مهام طلب ولا عدّادات: الكتابة على الطلب + الإيصال فقط.
    const collections = store.commits.flat().map((w) => w.collection);
    expect(collections.every((c) => c === "Orders" || c === PAYMENT_RECEIPTS)).toBe(true);
    expect(collections).not.toContain("WindCheckoutOutbox");
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
  });

  it("records a review instead of applying a mismatched amount", async () => {
    const store = storeWith(receipt({ amount: "1000" }));
    const result = await processPaymentReceipt(RECEIPT_ID, { store });
    expect(result.state).toBe("late_payment_review");
    const order = (await store.get("Orders", ORDER_ID)).data;
    expect(order["Financial Status"]).toBe("pending");
    expect(paymentReviewBadge(order)).toMatchObject({ tone: "review", reason: "amount_or_currency_mismatch" });
    expect(latePaymentBadge(order)).toBeNull();
  });

  it("does nothing on a repeated delivery", async () => {
    const store = storeWith();
    await processPaymentReceipt(RECEIPT_ID, { store });
    const commitsAfterFirst = store.commits.length;
    const again = await processPaymentReceipt(RECEIPT_ID, { store });
    expect(again.replay).toBe(true);
    expect(store.commits).toHaveLength(commitsAfterFirst);
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed attempt on a COD order out of the safety net", async () => {
    const store = storeWith(receipt({ status: "FAILURE", responseCode: "DECLINED" }));
    const result = await processPaymentReceipt(RECEIPT_ID, { store });
    expect(result).toMatchObject({ state: "review", reason: "PAYMENT_METHOD_MISMATCH" });
    expect((await store.get("Orders", ORDER_ID)).data["Financial Status"]).toBe("pending");
    expect(mocks.sendNewOrderNotification).not.toHaveBeenCalled();
  });
});

describe("علامات صفحة الطلب", () => {
  it("shows the Arabic review text for a known reason", () => {
    const badge = paymentReviewBadge({ "Payment Review": { reason: "order_shipped" } });
    expect(badge.tone).toBe("review");
    expect(badge.text).toContain("أوقف التحصيل");
  });

  it("falls back to a generic review text and hides itself when there is nothing", () => {
    expect(paymentReviewBadge({ "Payment Review": { reason: "unknown" } }).text).toBe("دفعة تحتاج مراجعة");
    expect(paymentReviewBadge({})).toBeNull();
    expect(latePaymentBadge({ "Late Payment": { applied: false } })).toBeNull();
  });
});
