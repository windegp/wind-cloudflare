// إيميل الأدمن للدفع المتأخر: يُرسل مع FCM في كل الحالات، وفشل أحدهما لا يمنع
// الآخر ولا يمنع تسجيل الدفعة، وبلا أي بيانات عميل.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendNewOrderNotification: vi.fn() }));
vi.mock("@/lib/fcmAdmin", () => ({ sendNewOrderNotification: mocks.sendNewOrderNotification }));

import { applyLateCardPayment, notifyAdminEmail } from "@/lib/lateCardPayment";
import { ADMIN_EMAIL, EMAIL_FROM } from "@/lib/constants";

const ORDER_ID = "WIND-D-11111111-2222-4333-8444-555555555555";
const TX = "TX-000000000001";
const order = { "Order Number": 1900, Total: 1250, Currency: "EGP", "Financial Status": "pending", "Payment Method": "cod" };

class FakeStore {
  constructor(docs = {}) { this.docs = new Map(); this.counter = 0;
    for (const [k, v] of Object.entries(docs)) this.write(k, v); }
  write(path, data) { this.counter += 1; this.docs.set(path, { data: { ...data }, version: `v${this.counter}` }); }
  async get(collection, id) { const row = this.docs.get(`${collection}/${id}`); return row ? { id, version: row.version, data: { ...row.data } } : null; }
  async commit(writes) {
    for (const w of writes) {
      const row = this.docs.get(`${w.collection}/${w.id}`);
      if (w.version && (!row || row.version !== w.version)) throw Object.assign(new Error("version"), { code: "ORDER_WRITE_CONFLICT" });
    }
    for (const w of writes) {
      const key = `${w.collection}/${w.id}`;
      const current = this.docs.get(key)?.data || {};
      this.write(key, w.merge ? { ...current, ...w.data } : { ...w.data });
    }
  }
}

const storeWith = () => new FakeStore({ [`Orders/${ORDER_ID}`]: order });
const emailCall = () => fetch.mock.calls.find(([url]) => String(url).includes("resend.com"));
const emailBody = () => JSON.parse(emailCall()[1].body);

beforeEach(() => {
  process.env.RESEND_API_KEY = "resend-test-key";
  mocks.sendNewOrderNotification.mockReset();
  mocks.sendNewOrderNotification.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "email-1" }), { status: 200 })));
});

describe("إيميل الأدمن للدفع المتأخر", () => {
  it("sends both the push and the email when the payment is applied", async () => {
    const store = storeWith();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "applied" });
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
    const [url, options] = emailCall();
    expect(url).toBe("https://api.resend.com/emails");
    expect(options.headers.Authorization).toBe("Bearer resend-test-key");
    expect(options.headers["Idempotency-Key"]).toContain(TX);
    const body = emailBody();
    expect(body.to).toBe(ADMIN_EMAIL);
    expect(body.from).toBe(EMAIL_FROM);
    expect(body.subject).toContain("#1900");
    expect(body.html).toContain("#1900");
    expect(body.html).toContain("1250 EGP");
    expect(body.html).toContain(TX);
    // بلا بيانات عميل: لا بريد ولا هاتف داخل الرسالة.
    expect(body.html).not.toContain("@");
    errorSpy.mockRestore();
  });

  it("sends an email for a mismatch too, and still records the review", async () => {
    const store = storeWith();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1000, currency: "EGP", store });
    expect(emailBody().subject).toContain("مراجعة أو استرداد");
    expect((await store.get("Orders", ORDER_ID)).data["Financial Status"]).toBe("pending");
    errorSpy.mockRestore();
  });

  it("keeps the payment and the push when the email provider rejects", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const store = storeWith();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "applied" });
    expect((await store.get("Orders", ORDER_ID)).data["Financial Status"]).toBe("paid");
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls.flat().join(" ")).toContain("late_card_payment_email_failed");
    errorSpy.mockRestore();
  });

  it("still sends the email when the push fails", async () => {
    mocks.sendNewOrderNotification.mockRejectedValue(new Error("fcm down"));
    const store = storeWith();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "applied" });
    expect(emailCall()).toBeTruthy();
    expect(errorSpy.mock.calls.flat().join(" ")).toContain("late_card_payment_push_failed");
    errorSpy.mockRestore();
  });

  it("sends no email and does not fail when email is not configured", async () => {
    delete process.env.RESEND_API_KEY;
    const store = storeWith();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyLateCardPayment({ orderId: ORDER_ID, transactionId: TX, amount: 1250, currency: "EGP", store }))
      .toEqual({ outcome: "applied" });
    expect(emailCall()).toBeUndefined();
    expect(mocks.sendNewOrderNotification).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("skips an unknown outcome", async () => {
    expect(await notifyAdminEmail({ orderId: ORDER_ID, outcome: "something_else" }))
      .toEqual({ skipped: "unknown_outcome" });
    expect(emailCall()).toBeUndefined();
  });
});
