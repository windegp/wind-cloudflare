import { beforeEach, expect, it, vi } from "vitest";

const store = {};
const versions = {};
// مخزن سيرفر في الذاكرة بنفس شروط النسخة: أي تعارض يُسقط الـcommit كله.
const commit = vi.fn(async (writes) => {
  const key = (w) => `${w.collection}/${w.id}`;
  for (const w of writes) {
    const ok = w.create ? !store[key(w)] : store[key(w)] && w.version === (versions[key(w)] || 0);
    if (!ok) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
  }
  for (const w of writes) {
    Object.assign((store[key(w)] ||= {}), w.data);
    versions[key(w)] = (versions[key(w)] || 0) + 1;
  }
});
vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: {
    getData: async (collection, id) => store[`${collection}/${id}`] ?? null,
    get: async (collection, id) => {
      const key = `${collection}/${id}`;
      return store[key] ? { data: structuredClone(store[key]), version: versions[key] || 0 } : null;
    },
    commit: (...a) => commit(...a),
  },
}));
vi.mock("@/lib/durablePaymentWebhook", () => ({ durablePaymentWebhook: vi.fn(async () => null) }));
vi.mock("@/lib/kashier", () => ({ verifyWebhookSignature: vi.fn(async (d, sig) => sig === "ok") }));
vi.mock("@/lib/checkoutQuoteToken", () => ({ verifyCheckoutQuote: vi.fn(async () => null) }));
const notify = vi.fn(async () => {});
vi.mock("@/lib/fcmAdmin", () => ({ sendNewOrderNotification: (...a) => notify(...a) }));
const paidEmail = vi.fn(async () => ({ sent: true }));
vi.mock("@/lib/legacyCardPaidEmail", () => ({ sendLegacyCardPaidEmails: (...a) => paidEmail(...a) }));

import { POST } from "@/app/api/webhooks/kashier/route";

let n = 0;
const call = (data, sig = "ok", event = "pay") =>
  POST(new Request("https://windeg.com/api/webhooks/kashier", { method: "POST",
    headers: { "x-kashier-signature": sig, "cf-connecting-ip": `1.1.1.${++n}` },
    body: JSON.stringify({ event, data }) }));
const pay = (id) => ({ merchantOrderId: id, status: "SUCCESS", amount: 100, currency: "EGP", transactionId: "tx1", signatureKeys: ["merchantOrderId", "transactionId", "amount", "currency", "status", "transactionResponseCode"] });

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  for (const k of Object.keys(versions)) delete versions[k];
  commit.mockClear(); notify.mockReset(); notify.mockResolvedValue(undefined);
  paidEmail.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

it("marks the order paid and clears the abandoned flag for an existing customer", async () => {
  store["Orders/A1"] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP", Email: "a@b.com" };
  store["Customers/a@b.com"] = { "Total Orders": 0, hasAbandoned: true, segments: ["Abandoned_Checkout"] };
  const res = await call(pay("A1"));
  expect(res.status).toBe(200);
  expect(store["Orders/A1"]["Financial Status"]).toBe("paid");
  expect(store["Customers/a@b.com"].hasAbandoned).toBe(false);
  expect(store["Customers/a@b.com"].segments).toEqual(["Purchased_Once"]);
});

it("a failing push notification does not stop the customer update", async () => {
  notify.mockRejectedValue(new Error("fcm down"));
  store["Orders/A2"] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP", Email: "c@d.com" };
  store["Customers/c@d.com"] = { "Total Orders": 0, hasAbandoned: true };
  expect((await call(pay("A2"))).status).toBe(200);
  expect(store["Customers/c@d.com"].hasAbandoned).toBe(false);
});

it("still rejects a bad signature and logs the reason without changing the order", async () => {
  store["Orders/A3"] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP" };
  const res = await call(pay("A3"), "bad");
  expect(res.status).toBe(401);
  expect(store["Orders/A3"]["Financial Status"]).toBe("pending_payment");
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("INVALID_SIGNATURE"));
});

it("still ignores an amount mismatch (order stays unpaid) and a retry is not dropped", async () => {
  store["Orders/A4"] = { "Financial Status": "pending_payment", Total: 999, Currency: "EGP" };
  expect((await call(pay("A4"))).status).toBe(200);
  expect(store["Orders/A4"]["Financial Status"]).toBe("pending_payment");
  store["Orders/A4"].Total = 100;
  await call(pay("A4"));
  expect(store["Orders/A4"]["Financial Status"]).toBe("paid");
});

it("sends the paid email from the webhook so closing thank-you early does not lose it", async () => {
  store["Orders/A5"] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP", Email: "e@f.com" };
  expect((await call(pay("A5"))).status).toBe(200);
  expect(paidEmail).toHaveBeenCalledWith(expect.objectContaining({
    orderId: "A5",
    orderData: expect.objectContaining({ Email: "e@f.com", "Financial Status": "paid" }),
  }));
});

it("still asks the email helper for an already-paid order so a missed email can be sent", async () => {
  store["Orders/A6"] = { "Financial Status": "paid", Total: 100, Currency: "EGP", Email: "g@h.com" };
  expect((await call(pay("A6"))).status).toBe(200);
  expect(paidEmail).toHaveBeenCalledTimes(1);
});

it("logs ORDER_NOT_FOUND for an unknown merchantOrderId", async () => {
  expect((await call(pay("NOPE"))).status).toBe(200);
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("ORDER_NOT_FOUND"));
});

it.each(["FAILURE", "PENDING"])("a %s event does not block the successful payment that follows", async (status) => {
  const id = `R-${status}`;
  store[`Orders/${id}`] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP" };
  await call({ ...pay(id), status });
  expect(store[`Orders/${id}`]["Financial Status"]).toBe("pending_payment");
  await call(pay(id));
  expect(store[`Orders/${id}`]["Financial Status"]).toBe("paid");
});

it.each(["merchantOrderId", "transactionId", "amount", "currency", "status", "transactionResponseCode"])("rejects a webhook whose signature does not cover %s", async (field) => {
  const id = `U-${field}`;
  store[`Orders/${id}`] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP" };
  const data = pay(id);
  data.signatureKeys = data.signatureKeys.filter((key) => key !== field);
  expect((await call(data)).status).toBe(401);
  expect(store[`Orders/${id}`]["Financial Status"]).toBe("pending_payment");
});

it("two concurrent success webhooks count the order once", async () => {
  store["Orders/C1"] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP", Email: "x@y.com" };
  store["settings/siteSettings"] = { counters: { orders: 5, sales: 500, customers: 2, products: 9 } };
  await Promise.all([call(pay("C1")), call(pay("C1"))]);
  expect(store["Customers/x@y.com"]["Total Orders"]).toBe(1);
  expect(store["settings/siteSettings"].counters).toEqual({ orders: 6, sales: 600, customers: 3, products: 9 });
  expect(notify).toHaveBeenCalledTimes(1);
});

it("a failing order write returns 500 so Kashier retries", async () => {
  store["Orders/F1"] = { "Financial Status": "pending_payment", Total: 100, Currency: "EGP" };
  commit.mockRejectedValueOnce(new Error("storage down"));
  expect((await call(pay("F1"))).status).toBe(500);
  expect((await call(pay("F1"))).status).toBe(200);
  expect(store["Orders/F1"]["Financial Status"]).toBe("paid");
});
