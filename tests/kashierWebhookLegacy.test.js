import { beforeEach, expect, it, vi } from "vitest";

const store = {};
const setDocMock = vi.fn(async (ref, data) => { Object.assign(store[ref.path] ||= {}, data); });
vi.mock("firebase/firestore/lite", () => ({
  doc: (_db, c, id) => ({ path: `${c}/${id}` }),
  getDoc: async (ref) => ({ exists: () => !!store[ref.path], data: () => store[ref.path] }),
  setDoc: (...a) => setDocMock(...a),
  updateDoc: vi.fn(async () => {}),
  increment: (n) => n,
}));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
// Reads moved to the service-account store; serve them from the same test store.
vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: {
    getData: async (collection, id) => store[`${collection}/${id}`] ?? null,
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
  setDocMock.mockClear(); notify.mockReset(); notify.mockResolvedValue(undefined);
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
