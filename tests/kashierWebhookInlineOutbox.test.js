// ويب هوك كاشير المؤجّل: بعد تطبيق الدفع تُنفَّذ مهام الطلب الأربع في نفس
// الطلب (waitUntil)، وفشل مهمة لا يمسّ الدفع ولا ردّ كاشير، والتكرار لا يرسل مرتين.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
const TYPES = ["customer_counters", "admin_email", "customer_email", "admin_push"];

const h = vi.hoisted(() => ({ store: null, docs: new Map(), durable: vi.fn(), handlers: {} }));

vi.mock("firebase/firestore/lite", () => ({
  doc: () => ({ path: "x" }), getDoc: async () => ({ exists: () => false, data: () => null }),
  setDoc: vi.fn(), updateDoc: vi.fn(), increment: (n) => n,
}));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: { get: (...a) => h.store.get(...a), commit: (...a) => h.store.commit(...a), getData: async () => null },
}));
vi.mock("@/lib/durablePaymentWebhook", () => ({ durablePaymentWebhook: (...a) => h.durable(...a) }));
vi.mock("@/lib/kashier", () => ({ verifyWebhookSignature: vi.fn(async () => true) }));
vi.mock("@/lib/checkoutQuoteToken", () => ({ verifyCheckoutQuote: vi.fn(async () => null) }));
vi.mock("@/lib/fcmAdmin", () => ({ sendNewOrderNotification: vi.fn() }));
vi.mock("@/lib/legacyCardPaidEmail", () => ({ sendLegacyCardPaidEmails: vi.fn() }));
// الاختبار يريد أثر التنفيذ قبل أن يُفحص، فالتنفيذ الخلفي يُنتظر هنا.
vi.mock("@/lib/whatsappSend", () => ({ dispatchInBackground: async (promise) => { await promise; return { background: true }; } }));
vi.mock("@/lib/checkoutDeliveryHandlers", () => ({ checkoutDeliveryHandlers: () => h.handlers }));

import { POST } from "@/app/api/webhooks/kashier/route";

const docKey = (collection, id) => `${collection}/${id}`;
const seed = (collection, id, data) => h.docs.set(docKey(collection, id), { data: structuredClone(data), version: String(Math.random()) });

const body = (orderId = ORDER) => ({
  event: "pay",
  data: { merchantOrderId: orderId, transactionId: "TX-1", amount: "1660.00", currency: "EGP", status: "SUCCESS", transactionResponseCode: "00", signatureKeys: ["merchantOrderId", "transactionId", "amount", "currency", "status", "transactionResponseCode"] },
});

const call = () => POST(new Request("https://windeg.com/api/webhooks/kashier", {
  method: "POST", headers: { "x-kashier-signature": "a".repeat(64), "cf-connecting-ip": "2.2.2.2" },
  body: JSON.stringify(body()),
}));

const jobState = (type) => h.docs.get(docKey("WindCheckoutOutbox", `${ORDER}.${type}`)).data.state;

beforeEach(() => {
  process.env.CHECKOUT_DURABLE_WEBHOOK_ENABLED = "true";
  h.docs.clear();
  h.handlers = Object.fromEntries(TYPES.map((type) => [type, vi.fn(async () => ({ providerId: `p-${type}` }))]));
  h.durable.mockReset();
  h.durable.mockResolvedValue({ status: 200, code: "applied" });
  for (const type of TYPES) seed("WindCheckoutOutbox", `${ORDER}.${type}`, { orderId: ORDER, type, state: "pending", attempts: 0, nextAttemptAt: new Date(Date.now() - 1000).toISOString() });
  seed("WindCheckoutAttempts", ORDER, { status: "paid" });
  seed("Orders", ORDER, { Name: ORDER, "Financial Status": "paid" });
  h.store = {
    get: vi.fn(async (collection, id) => structuredClone(h.docs.get(docKey(collection, id)) || null)),
    commit: vi.fn(async (writes) => {
      for (const write of writes) {
        const current = h.docs.get(docKey(write.collection, write.id));
        if (!current || current.version !== write.version) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      }
      for (const write of writes) {
        const current = h.docs.get(docKey(write.collection, write.id));
        h.docs.set(docKey(write.collection, write.id), { data: { ...current.data, ...write.data }, version: String(Math.random()) });
      }
    }),
  };
});

describe("ويب هوك كاشير: تنفيذ المهام داخل الطلب", () => {
  it("الدفع يُطبَّق فتُنفَّذ المهام الأربع ويُعلَّم كل منها", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ code: "applied" });
    for (const type of TYPES) {
      expect(h.handlers[type]).toHaveBeenCalledTimes(1);
    }
    expect(jobState("customer_counters")).toBe("done");
    expect(jobState("customer_email")).toBe("sent");
    expect(jobState("admin_email")).toBe("sent");
    expect(jobState("admin_push")).toBe("done");
  });

  it("فشل مهمة: الدفع يبقى مطبَّقًا والمهمة تصير retry والباقي يكمل", async () => {
    h.handlers.customer_email = vi.fn(async () => { throw new Error("provider down"); });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ code: "applied" });
    expect(jobState("customer_email")).toBe("retry");
    expect(jobState("customer_counters")).toBe("done");
    expect(jobState("admin_email")).toBe("sent");
    expect(h.docs.get(docKey("WindCheckoutAttempts", ORDER)).data.status).toBe("paid");
  });

  it("ويب هوك مكرر: لا إرسال ثانٍ لأي مهمة", async () => {
    await call();
    for (const type of TYPES) h.handlers[type].mockClear();
    const second = await call();
    expect(second.status).toBe(200);
    for (const type of TYPES) expect(h.handlers[type]).not.toHaveBeenCalled();
  });

  it("توقيع مرفوض: لا تنفيذ أي مهمة", async () => {
    h.durable.mockResolvedValue({ status: 401, code: "INVALID_SIGNATURE" });
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: "INVALID_SIGNATURE" });
    for (const type of TYPES) expect(h.handlers[type]).not.toHaveBeenCalled();
    expect(jobState("customer_email")).toBe("pending");
  });

  it("حالة غير مطبَّقة (review) لا تُنفّذ مهام", async () => {
    h.durable.mockResolvedValue({ status: 200, code: "review" });
    await call();
    for (const type of TYPES) expect(h.handlers[type]).not.toHaveBeenCalled();
  });
});

describe("دفع ناجح لم يكتمل طلبه", () => {
  it("يرد 503 حتى يعيد كاشير الإرسال، ولا يشغّل المهام", async () => {
    h.durable.mockResolvedValue({ status: 200, code: "order_failed" });
    expect((await call()).status).toBe(503);
    for (const type of TYPES) expect(h.handlers[type]).not.toHaveBeenCalled();
  });
});
