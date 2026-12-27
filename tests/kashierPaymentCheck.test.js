// الخطوة ١: سؤال كاشير قبل استبدال محاولة بطاقة غير مدفوعة.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  lookupKashierOrder: vi.fn(),
  ensurePaidOrder: vi.fn(),
  verifyAdminPermission: vi.fn(),
}));
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/kashierOrderLookup", async (importOriginal) => ({
  ...(await importOriginal()),
  lookupKashierOrder: mocks.lookupKashierOrder,
}));
vi.mock("@/lib/durablePaidOrder", () => ({ ensurePaidOrder: mocks.ensurePaidOrder }));
vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));

import { decideLookupOutcome, lookupKashierOrder, lookupBlocksReplacement } from "@/lib/kashierOrderLookup";
import { persistVerifiedCheckout, CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { GET as kashierCheck } from "@/app/api/admin/kashier-check/route";

// الوحدة مُحاكاة أعلاه لعزل بوابة الاستبدال؛ هنا نستخدم تنفيذها الحقيقي.
const realLookup = (await vi.importActual("@/lib/kashierOrderLookup")).lookupKashierOrder;

const ORDER_ID = "WIND-D-11111111-2222-4333-8444-555555555555";
const quote = { subtotal: 1000, discount: 0, shipping: 250, total: 1250, cartItems: [{ id: "A", qty: 1 }], lineItems: [{ productId: "A", price: 1000, quantity: 1 }], discountLines: [], customerIdentity: { email: "new@example.com", phone: "01012345678", governorate: "Cairo" } };
const input = { orderId: ORDER_ID, paymentMethod: "cod", quoteToken: "signed", formData: { email: "new@example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo" } };

let store, docs, versions, serial;
beforeEach(() => {
  mocks.lookupKashierOrder.mockReset();
  mocks.ensurePaidOrder.mockReset();
  mocks.ensurePaidOrder.mockResolvedValue({ ok: true, orderNumber: 1901 });
  mocks.verifyAdminPermission.mockReset();
  docs = new Map(); versions = new Map(); serial = 0;
  store = {
    get: vi.fn(async (c, id) => docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) || "seed" } : null),
    query: vi.fn(async () => []),
    commit: vi.fn(async writes => {
      if (writes.some(w => (w.create && docs.has(`${w.collection}/${w.id}`)) || (w.version && versions.get(`${w.collection}/${w.id}`) !== w.version))) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      for (const w of writes) { const key = `${w.collection}/${w.id}`;
        docs.set(key, w.merge && docs.has(key) ? { ...docs.get(key), ...structuredClone(w.data) } : structuredClone(w.data));
        versions.set(key, String(++serial)); }
    }),
  };
  // محاولة بطاقة غير مدفوعة قائمة (سيُطلب استبدالها بـCOD).
  // المحاولة عمرها دقيقتان افتراضيًا (داخل مهلة السماح).
  docs.set(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`, { schemaVersion: 1, orderId: ORDER_ID, paymentMethod: "card", status: "pending_payment", fingerprint: "old", financials: { total: 1250, currency: "EGP" }, customer: {}, createdAt: "2026-12-26T11:58:00.000Z" });
  versions.set(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`, "v1");
});
const run = (overrides = {}) => persistVerifiedCheckout({ ...input, ...overrides }, { store, verify: async () => structuredClone(quote), now: () => new Date("2026-12-26T12:00:00Z") });

describe("decideLookupOutcome", () => {
  const tx = (status, code, operation = "pay") => ({ operation, status, transactionResponseCode: code, transactionId: "TX-1", amount: 1250, currency: "EGP" });

  it("ignores a partial search hit for another order", () => {
    expect(decideLookupOutcome({ items: [{ merchantOrderId: `${ORDER_ID}-OLD`, status: "CAPTURED", transactions: [tx("SUCCESS", "00")] }], merchantOrderId: ORDER_ID }).outcome).toBe("none");
  });

  it("reads the decision from the matched order status only", () => {
    const captured = [{ merchantOrderId: ORDER_ID, status: "CAPTURED", transactions: [tx("SUCCESS", "00")] }];
    expect(decideLookupOutcome({ items: captured, merchantOrderId: ORDER_ID }).outcome).toBe("paid");
    for (const status of ["FAILED", "CANCELLED", "REVERSED", "EXPIRED", "REJECTED"]) {
      const items = [{ merchantOrderId: ORDER_ID, status, transactions: [tx("FAILURE", "05")] }];
      expect(decideLookupOutcome({ items, merchantOrderId: ORDER_ID }).outcome).toBe("failed");
    }
    for (const status of ["INITIATED", "AUTHORIZED", "AUTHENTICATION_IN_PROGRESS", "SOMETHING_NEW"]) {
      const items = [{ merchantOrderId: ORDER_ID, status, transactions: [tx("SUCCESS", "AUTHENTICATION_IN_PROGRESS")] }];
      expect(decideLookupOutcome({ items, merchantOrderId: ORDER_ID }).outcome).toBe("unknown");
    }
  });

  it("does not call a started 3DS a payment (the real production payload)", () => {
    // رد كاشير الحقيقي: غلاف SUCCESS، والعملية SUCCESS بكود AUTHENTICATION_IN_PROGRESS،
    // والطلب غير CAPTURED — فليست دفعة.
    const payload = { merchantOrderId: ORDER_ID, status: "INITIATED", transactions: [
      { operation: "3dsecure_verify", status: "SUCCESS", transactionResponseCode: "AUTHENTICATION_IN_PROGRESS" }] };
    const result = decideLookupOutcome({ items: [payload], merchantOrderId: ORDER_ID });
    expect(result.outcome).toBe("unknown");
    expect(result.evidence.transaction.responseCode).toBe("AUTHENTICATION_IN_PROGRESS");
    expect(result.evidence.orderStatus.value).toBe("INITIATED");
    expect(lookupBlocksReplacement(result)).toBe(true);
  });

  it("blocks replacement on anything but a certain answer", () => {
    for (const outcome of ["unknown", "invalid_order_id", "contention"]) expect(lookupBlocksReplacement({ outcome })).toBe(true);
    for (const outcome of ["paid", "failed", "none"]) expect(lookupBlocksReplacement({ outcome })).toBe(false);
  });
});

describe("lookupKashierOrder", () => {
  const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });

  it("sends the raw secret key in Authorization and never in the URL", async () => {
    let seen;
    const fetchImpl = async (url, options) => { seen = { url, options }; return { ok: true, status: 200, json: async () => ({ status: "SUCCESS", data: [] }) }; };
    await realLookup({ orderId: ORDER_ID, fetchImpl, secret: "ksk_live_secret" });
    expect(seen.url).toBe(`https://api.kashier.io/v3/payment/orders?search=${encodeURIComponent(ORDER_ID)}`);
    expect(seen.options.headers.Authorization).toBe("ksk_live_secret");
    expect(seen.url).not.toContain("ksk_live_secret");
  });

  it("returns unknown for a network failure, a timeout and a 401", async () => {
    expect((await realLookup({ orderId: ORDER_ID, fetchImpl: async () => { throw new Error("timeout"); }, secret: "k" })).outcome).toBe("unknown");
    expect((await realLookup({ orderId: ORDER_ID, fetchImpl: async () => ({ ok: false, status: 401 }), secret: "k" }))).toMatchObject({ outcome: "unknown", httpStatus: 401 });
    expect((await realLookup({ orderId: ORDER_ID, fetchImpl: ok({ status: "FAILED" }), secret: "k" })).outcome).toBe("unknown");
  });

  it("refuses to call Kashier without a key or a valid order id", async () => {
    const fetchImpl = vi.fn();
    expect(await realLookup({ orderId: ORDER_ID, fetchImpl, secret: "" })).toEqual({ outcome: "not_configured" });
    expect(await realLookup({ orderId: "bad", fetchImpl, secret: "k" })).toEqual({ outcome: "invalid_order_id" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("قبل استبدال محاولة البطاقة", () => {
  it("applies a late success instead of replacing the attempt", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "paid", transactionId: "TX-9", amount: 1250, currency: "EGP" });
    const result = await run();
    expect(mocks.ensurePaidOrder).toHaveBeenCalledWith(expect.objectContaining({ orderId: ORDER_ID, transactionId: "TX-9" }));
    expect(result.status).toBe("paid");
  });

  it("refuses to replace when the answer is unclear", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "unknown" });
    await expect(run({ paymentMethod: "card" })).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_PENDING" });
    expect(store.commit).not.toHaveBeenCalled();
  });

  it.each(["cod", "instapay"])("an unclear answer never blocks %s", async (paymentMethod) => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "unknown" });
    expect(await run({ paymentMethod })).toMatchObject({ persisted: true, paymentMethod });
  });

  it("lets the customer switch when the attempt certainly failed", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "failed" });
    expect(await run()).toMatchObject({ status: "confirmed" });
    expect(mocks.lookupKashierOrder).toHaveBeenCalledTimes(1);
  });

  it("blocks a recent unknown, and lets a stale unknown through after 5 minutes", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "unknown" });
    // ٤ دقائق: محاولة كارت ثانية مقفولة.
    docs.set(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`, { ...docs.get(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`), createdAt: "2026-12-26T11:56:00.000Z" });
    await expect(run({ paymentMethod: "card" })).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_PENDING" });
    // ٥ دقائق بالظبط: تعدّي.
    docs.set(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`, { ...docs.get(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`), createdAt: "2026-12-26T11:55:00.000Z" });
    expect(await run({ paymentMethod: "card" })).toMatchObject({ status: "pending_payment" });
  });

  it("lets a missing createdAt through with a warning", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "unknown" });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const attempt = docs.get(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`);
    delete attempt.createdAt;
    docs.set(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`, attempt);
    expect(await run()).toMatchObject({ status: "confirmed" });
    expect(errorSpy.mock.calls.flat().join(" ")).toContain("checkout_attempt_age_unknown");
    errorSpy.mockRestore();
  });

  it("lets EXPIRED through immediately, whatever the age", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "failed", status: "EXPIRED" });
    expect(await run()).toMatchObject({ status: "confirmed" });
  });

  it("still applies a CAPTURED payment", async () => {
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "paid", transactionId: "TX-9", amount: 1250, currency: "EGP" });
    expect((await run()).status).toBe("paid");
  });

  it("never asks Kashier for a customer who did not start a card attempt", async () => {
    docs.delete(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`);
    expect(await run()).toMatchObject({ status: "confirmed" });
    expect(mocks.lookupKashierOrder).not.toHaveBeenCalled();
  });
});

describe("المسار التشخيصي", () => {
  it("is closed without an admin session and returns no key", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "unauthorized", status: 401 });
    const response = await kashierCheck(new Request(`https://windeg.com/api/admin/kashier-check?orderId=${ORDER_ID}`));
    expect(response.status).toBe(401);
    expect(mocks.lookupKashierOrder).not.toHaveBeenCalled();
  });

  it("returns the redacted evidence and leaks neither the key nor customer data", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: true, role: "owner" });
    process.env.KASHIER_SECRET_KEY = "ksk_live_secret_value";
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "unknown", orderFound: true, status: "INITIATED", responseCode: "AUTHENTICATION_IN_PROGRESS", httpStatus: 200,
      evidence: { orderStatus: { path: "data[0].status", value: "INITIATED" }, transaction: { path: "data[0].transactions[0]", operation: "3dsecure_verify", status: "SUCCESS", responseCode: "AUTHENTICATION_IN_PROGRESS" }, envelopeUsedForDecision: false } });
    const response = await kashierCheck(new Request(`https://windeg.com/api/admin/kashier-check?orderId=${ORDER_ID}`));
    const text = JSON.stringify(await response.json());
    expect(text).toContain("data[0].status");
    expect(text).not.toContain("ksk_live_secret_value");
    for (const secret of ["@", "01012345678", "Ali", "Address"]) expect(text).not.toContain(secret);
  });

  it("returns the verdict and the Kashier status only", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: true, role: "owner" });
    process.env.KASHIER_SECRET_KEY = "ksk_live_secret";
    mocks.lookupKashierOrder.mockResolvedValue({ outcome: "paid", orderFound: true, status: "SUCCESS", responseCode: "00", httpStatus: 200, transactionId: "TX-9", amount: 1250, currency: "EGP" });
    const response = await kashierCheck(new Request(`https://windeg.com/api/admin/kashier-check?orderId=${ORDER_ID}`));
    const body = await response.json();
    expect(body).toMatchObject({ configured: true, outcome: "paid", orderFound: true, kashierStatus: "SUCCESS", responseCode: "00", httpStatus: 200, timeoutMs: 8000 });
    expect(JSON.stringify(body)).not.toContain("ksk_live_secret");
  });
});

describe("دفع أكده كاشير لا يُستبدل أبدًا", () => {
  const paid = { outcome: "paid", transactionId: "TX-1", amount: 1250, currency: "EGP" };

  it.each([
    ["مبلغ مختلف", { ...paid, amount: 900 }, { ok: true }],
    ["تعذّر إنشاء الطلب المدفوع", paid, { ok: false, reason: "WRITE_CONFLICT" }],
  ])("%s: يُرفض التحويل إلى COD", async (_name, lookup, applied) => {
    mocks.lookupKashierOrder.mockResolvedValue(lookup);
    mocks.ensurePaidOrder.mockResolvedValue(applied);
    await expect(run()).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_PENDING" });
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${ORDER_ID}`).paymentMethod).toBe("card");
  });
});

describe("بطاقة مرفوضة", () => {
  const ask = (statuses, orderStatus = "PENDING") => decideLookupOutcome({ merchantOrderId: ORDER_ID, items: [{
    merchantOrderId: ORDER_ID, status: orderStatus,
    transactions: statuses.map((status) => ({ operation: "pay", status, transactionResponseCode: "51" })) }] }).outcome;

  it("كل العمليات فشلت: يكمل العميل حتى لو الطلب ما زال مفتوحًا", () => {
    expect(ask(["FAILURE"])).toBe("failed");
    expect(ask(["FAILURE", "FAILURE"])).toBe("failed");
  });

  it("عملية ناجحة أو معلّقة بين الفشل: لا قرار", () => {
    expect(ask(["SUCCESS", "FAILURE"])).toBe("unknown");
    expect(ask(["PENDING", "FAILURE"])).toBe("unknown");
    expect(ask(["FAILURE", "PENDING"])).toBe("unknown");
  });
});

describe("خطأ إعداد المفتاح", () => {
  it.each([{ outcome: "not_configured" }, { outcome: "unknown", httpStatus: 401 }, { outcome: "unknown", httpStatus: 403 }])(
    "لا يوقف الطلبات: %o", (result) => expect(lookupBlocksReplacement(result)).toBe(false));
});
