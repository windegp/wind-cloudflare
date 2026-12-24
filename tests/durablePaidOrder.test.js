// الطلب يُنشأ مرة واحدة عند إثبات الدفع، وأول من يعلم قد يكون الويب هوك أو
// الرجوع الموقَّع. هذه الاختبارات تثبت: طلب واحد، رقم واحد، ولا دفع يضيع.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { ensurePaidOrder } from "@/lib/durablePaidOrder";
import { receiveVerifiedPayment, PAYMENT_RECEIPTS } from "@/lib/durablePayments";
import { runCheckoutRecovery } from "@/lib/checkoutRecovery";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
const DRAFT = "WIND-A-11111111-2222-4333-8444-555555555555";
const ATTEMPT = `WindCheckoutAttempts/${ORDER}`;
const SEQ = "WindCheckoutEffects/order_sequence_v1";

let docs, serial, store;

const seed = (key, data) => docs.set(key, { data: structuredClone(data), version: String(++serial) });

function makeStore() {
  return {
    get: vi.fn(async (collection, id) => {
      const key = `${collection}/${id}`;
      return docs.has(key) ? structuredClone(docs.get(key)) : null;
    }),
    query: vi.fn(async () => []),
    commit: vi.fn(async (writes) => {
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        const existing = docs.get(key);
        if ((w.create && existing) || (w.version && existing?.version !== w.version)) {
          throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        }
      }
      serial += 1;
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        const data = w.merge && docs.has(key) ? { ...docs.get(key).data, ...structuredClone(w.data) } : structuredClone(w.data);
        docs.set(key, { data, version: String(serial) });
      }
    }),
  };
}

const seedAttempt = () => seed(ATTEMPT, {
  paymentMethod: "card", status: "pending_payment",
  customer: { email: "a+card@b.com", phone: "01055351494", firstName: "إسلام", lastName: "عبد الحكيم", address: "شارع", city: "القاهرة", governorate: "القاهرة" },
  financials: { subtotal: 370, discount: 0, shipping: 0, total: 370, currency: "EGP", lineItems: [{ productId: "P", price: 370, quantity: 1 }], discountLines: [] },
});
const seedDraft = () => seed(`Orders/${DRAFT}`, { Name: DRAFT, "Financial Status": "abandoned", Total: 370 });
const paidEvent = (over = {}) => ({ merchantOrderId: ORDER, transactionId: "tx-1", status: "SUCCESS", transactionResponseCode: "00", amount: "370.00", currency: "EGP", ...over });

beforeEach(() => {
  docs = new Map(); serial = 0; store = makeStore();
  seedAttempt(); seedDraft();
});

const orders = () => [...docs.keys()].filter((k) => k.startsWith("Orders/"));
const jobs = () => [...docs.keys()].filter((k) => k.startsWith("WindCheckoutOutbox/"));

describe("إنشاء الطلب عند إثبات الدفع", () => {
  it("دفع ناجح ينشئ طلبًا واحدًا ويصرف رقمًا واحدًا ويحوّل المسودة", async () => {
    const first = await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store });
    expect(first).toMatchObject({ ok: true, orderNumber: 1851 });
    expect(docs.get(`Orders/${ORDER}`).data).toMatchObject({ "Financial Status": "paid", "Payment Reference": "tx-1", Total: 370, "Order Number": 1851 });
    expect(docs.get(SEQ).data.lastNumber).toBe(1851);
    expect(jobs()).toHaveLength(4);
    expect(docs.get(`Orders/${DRAFT}`).data["Financial Status"]).toBe("converted");

    const again = await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store });
    expect(again).toMatchObject({ ok: true, replay: true, orderNumber: 1851 });
    expect(orders().filter((k) => k === `Orders/${ORDER}`)).toHaveLength(1);
    expect(docs.get(SEQ).data.lastNumber).toBe(1851);
    expect(jobs()).toHaveLength(4);
  });

  it("الويب هوك أولًا ثم الرجوع: طلب واحد ورقم واحد", async () => {
    const hook = await receiveVerifiedPayment(paidEvent(), { store });
    expect(hook.state).toBe("applied");
    const returned = await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store });
    expect(returned).toMatchObject({ ok: true, replay: true, orderNumber: 1851 });
    expect(docs.get(SEQ).data.lastNumber).toBe(1851);
    expect(jobs()).toHaveLength(4);
  });

  it("الرجوع أولًا ثم الويب هوك: طلب واحد ولا مهام مكررة", async () => {
    expect(await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store })).toMatchObject({ ok: true, orderNumber: 1851 });
    const hook = await receiveVerifiedPayment(paidEvent(), { store });
    expect(hook.state).toBe("applied");
    expect(docs.get(SEQ).data.lastNumber).toBe(1851);
    expect(jobs()).toHaveLength(4);
  });

  it("ويب هوك مكرر لا يضاعف الطلب ولا الرقم ولا المهام", async () => {
    expect((await receiveVerifiedPayment(paidEvent(), { store })).state).toBe("applied");
    expect((await receiveVerifiedPayment(paidEvent(), { store })).state).toBe("applied");
    expect(docs.get(SEQ).data.lastNumber).toBe(1851);
    expect(jobs()).toHaveLength(4);
    const receipts = [...docs.keys()].filter((k) => k.startsWith(`${PAYMENT_RECEIPTS}/`));
    expect(receipts).toHaveLength(1);
  });

  it("دفع مدفوع وفشل إنشاء الطلب: لا يضيع الدفع، والحالة غير نهائية وتُعاد", async () => {
    const commit = store.commit;
    let failNext = true;
    store.commit = vi.fn(async (writes) => {
      if (failNext && writes.some((w) => w.collection === "Orders" && w.create)) {
        failNext = false;
        throw Object.assign(new Error("storage down"), { code: "STORAGE_UNAVAILABLE" });
      }
      return commit(writes);
    });

    const first = await receiveVerifiedPayment(paidEvent(), { store });
    expect(first.state).toBe("order_failed");
    expect(docs.has(`Orders/${ORDER}`)).toBe(false);
    const receipt = docs.get(`${PAYMENT_RECEIPTS}/${first.receiptId}`);
    expect(receipt.data.state).toBe("order_failed");
    expect(receipt.data.nextAttemptAt).toBeTruthy();

    const retried = await receiveVerifiedPayment(paidEvent(), { store });
    expect(retried.state).toBe("applied");
    expect(docs.get(`Orders/${ORDER}`).data).toMatchObject({ "Financial Status": "paid", "Order Number": 1851 });
  });

  it("محاولة بلا محاولة محفوظة لا تُخترع لها طلب", async () => {
    docs.delete(ATTEMPT);
    expect(await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store })).toMatchObject({ ok: false, reason: "CANONICAL_ORDER_MISSING" });
    expect(docs.has(`Orders/${ORDER}`)).toBe(false);
  });

  it("محاولة ليست بطاقة لا تُنشئ طلبًا مدفوعًا", async () => {
    seed(ATTEMPT, { paymentMethod: "cod", status: "confirmed", customer: {}, financials: { total: 370, currency: "EGP" } });
    expect(await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store })).toMatchObject({ ok: false, reason: "PAYMENT_METHOD_MISMATCH" });
  });

  it("معاملة ناجحة ثانية لا تنشئ طلبًا ثانيًا وتُوسم للمراجعة", async () => {
    expect(await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store })).toMatchObject({ ok: true });
    expect(await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-2", store })).toMatchObject({ ok: false, reason: "SECOND_SUCCESSFUL_TRANSACTION" });
    expect(docs.get(SEQ).data.lastNumber).toBe(1851);
  });
});

describe("بعد الدفع: الحساب والاسترداد", () => {
  it("العميل المسجَّل: الطلب المدفوع يُربط بحسابه", async () => {
    const attempt = docs.get(ATTEMPT).data;
    seed(ATTEMPT, { ...attempt, accountPhone: "01055351494" });
    await ensurePaidOrder({ orderId: ORDER, transactionId: "tx-1", store });
    expect(docs.get(`WindOrderLinks/${ORDER}`).data).toMatchObject({ accountPhone: "01055351494", state: "linked" });
  });

  it("الاسترداد يلتقط دفعًا فشل إنشاء طلبه", async () => {
    const listDue = vi.fn(async () => []);
    await runCheckoutRecovery({ store: { listDue } });
    expect(listDue.mock.calls[0][1].states).toContain("order_failed");
  });
});
