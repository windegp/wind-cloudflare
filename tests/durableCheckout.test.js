import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
// بوابة سؤال كاشير قبل الاستبدال: هذه الاختبارات تخص التخزين وحده، فنجيب
// بفشل مؤكد للمحاولة (الحالة التي تسمح بالاستبدال).
vi.mock("@/lib/kashierOrderLookup", async (importOriginal) => ({
  ...(await importOriginal()),
  lookupKashierOrder: vi.fn(async () => ({ outcome: "failed" })),
}));
import { orderDisplayLabel } from "@/lib/orderDisplayNumber";
import { persistVerifiedCheckout, readCheckoutStatus, CHECKOUT_ATTEMPTS, ORDER_NUMBER_COLLECTION, ORDER_SEQUENCE_ID, orderNumberIndexId } from "@/lib/durableCheckout";

const quote = { subtotal: 1000, discount: 150, shipping: 70, total: 920, cartItems: [{ id: "A", qty: 1 }], lineItems: [{ productId: "A", price: 1000, quantity: 1 }], discountLines: [{ source: "first_order", amount: 150, label: "خصم الطلب الأول" }], customerIdentity: { email: "new@example.com", phone: "01012345678", governorate: "Cairo" } };
const input = { orderId: "WIND-reliability-123", paymentMethod: "cod", quoteToken: "signed", formData: { email: "new@example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo" } };
let store, docs, verify, versions, serial;
beforeEach(() => {
  docs = new Map(); versions = new Map(); serial = 0;
  verify = vi.fn(async () => structuredClone(quote));
  store = {
    get: vi.fn(async (c, id) => docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) || "seed" } : null),
    query: vi.fn(async () => []),
    commit: vi.fn(async writes => {
      if (writes.some(w => (w.create && docs.has(`${w.collection}/${w.id}`)) || (w.version && versions.get(`${w.collection}/${w.id}`) !== w.version))) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        const next = w.merge && docs.has(key) ? { ...docs.get(key), ...structuredClone(w.data) } : structuredClone(w.data);
        docs.set(key, next); versions.set(key, String(++serial));
      }
    }),
  };
});
const run = (over = {}) => persistVerifiedCheckout({ ...input, ...over }, { store, verify, now: () => new Date("2026-11-23T14:00:00Z") });
describe("durable checkout foundation", () => {
  it("atomically persists the canonical snapshot, projection and jobs, without sending", async () => {
    expect(await run()).toMatchObject({ persisted: true, replay: false, status: "confirmed" });
    expect(store.commit).toHaveBeenCalledTimes(1);
    expect(docs.size).toBe(10);
    // Purchase من السيرفر: مهمة واحدة في نفس الـcommit، ما بتبعتش هنا.
    expect(docs.has(`WindCheckoutOutbox/${input.orderId}.meta_purchase`)).toBe(true);
    expect(docs.get(`Orders/${input.orderId}`)).toMatchObject({ Total: 920, "Financial Status": "pending" });
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).financials.lineItems).toEqual(quote.lineItems);
  });
  it("never reads or reserves a number for a manual test order and retains its label on replay", async () => {
    const options = { store, verify, isManualTestOrder: true };
    const test = await persistVerifiedCheckout(input, options);
    const record = docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`);
    const projection = docs.get(`Orders/${input.orderId}`);
    expect(test).not.toHaveProperty("orderNumber");
    expect(record).toMatchObject({ orderId: input.orderId, isTest: true });
    expect(projection).toMatchObject({ Name: input.orderId, isTest: true });
    expect(projection).not.toHaveProperty("Order Number");
    expect(orderDisplayLabel(record)).toBe(input.orderId);
    expect(orderDisplayLabel(projection)).toBe(input.orderId);
    expect(store.get.mock.calls.some(([collection]) => collection === ORDER_NUMBER_COLLECTION)).toBe(false);
    expect([...docs.keys()].some((key) => key.startsWith(`${ORDER_NUMBER_COLLECTION}/`) || key.endsWith(".customer_counters"))).toBe(false);
    expect(await persistVerifiedCheckout(input, options)).toMatchObject({ replay: true, orderId: input.orderId });
    expect(store.commit).toHaveBeenCalledOnce();
    expect(await run({ orderId: "WIND-next-real-123" })).toMatchObject({ orderNumber: 1851 });
  });

  it("replays an older manual test order marked only in Orders without changing its number", async () => {
    await run();
    const projection = docs.get(`Orders/${input.orderId}`);
    projection.isTest = true; // Old manual flow marked the projection after persistence.
    const before = structuredClone(docs);
    store.get.mockClear();
    store.commit.mockClear();

    await expect(persistVerifiedCheckout(input, { store, verify, isManualTestOrder: true }))
      .resolves.toMatchObject({ replay: true, legacyTestReplay: true, orderId: input.orderId, orderNumber: 1851 });
    expect(store.get.mock.calls).toEqual([[CHECKOUT_ATTEMPTS, input.orderId], ["Orders", input.orderId]]);
    expect(store.commit).not.toHaveBeenCalled();
    expect(docs).toEqual(before);
    expect([...docs.keys()].filter((key) => key.startsWith(`${CHECKOUT_ATTEMPTS}/`))).toEqual([`${CHECKOUT_ATTEMPTS}/${input.orderId}`]);
  });

  it.each([undefined, false, "true"])("does not reinterpret a canonical attempt with an unproven projection marker (%s)", async (marker) => {
    await run();
    docs.get(`Orders/${input.orderId}`).isTest = marker;
    store.commit.mockClear();
    await expect(persistVerifiedCheckout(input, { store, verify, isManualTestOrder: true }))
      .rejects.toMatchObject({ code: "CHECKOUT_ID_REUSED", status: 409 });
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("does not consult the projection to override a fingerprint mismatch or explicit canonical marker", async () => {
    await run();
    docs.get(`Orders/${input.orderId}`).isTest = true;
    const options = { store, verify, isManualTestOrder: true };
    store.get.mockClear();
    store.commit.mockClear();
    await expect(persistVerifiedCheckout({ ...input, formData: { ...input.formData, address: "Changed" } }, options))
      .rejects.toMatchObject({ code: "CHECKOUT_ID_REUSED" });
    docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).isTest = false;
    await expect(persistVerifiedCheckout(input, options)).rejects.toMatchObject({ code: "CHECKOUT_ID_REUSED" });
    expect(store.get.mock.calls).toEqual([[CHECKOUT_ATTEMPTS, input.orderId], [CHECKOUT_ATTEMPTS, input.orderId]]);
    expect(store.commit).not.toHaveBeenCalled();
  });

  it.each([undefined, false, true, "true"])("does not consult the exception for normal orders, regardless of projection marker (%s)", async (marker) => {
    await run();
    docs.get(`Orders/${input.orderId}`).isTest = marker;
    store.get.mockClear();
    store.commit.mockClear();
    const receipt = await persistVerifiedCheckout(input, { store, verify, isManualTestOrder: false });
    expect(receipt).toMatchObject({ replay: true, orderNumber: 1851 });
    expect(receipt).not.toHaveProperty("legacyTestReplay");
    // قراءة نافذة وضع الاختبار بقت جزء من المسار (قبل أي تخصيص رقم)،
    // والقراءة الوحيدة التانية هي المحاولة نفسها.
    expect(store.get.mock.calls.filter(([c]) => c !== "WindTestMode")).toEqual([[CHECKOUT_ATTEMPTS, input.orderId]]);
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("ignores public test flags for creation and replay, even with a true projection marker", async () => {
    const payloadFlags = { isTest: true, isManualTestOrder: true };
    expect(await run(payloadFlags)).toMatchObject({ orderNumber: 1851 });
    docs.get(`Orders/${input.orderId}`).isTest = true;
    store.get.mockClear();
    store.commit.mockClear();
    const receipt = await run(payloadFlags);
    expect(receipt).toMatchObject({ replay: true, orderNumber: 1851 });
    expect(receipt).not.toHaveProperty("legacyTestReplay");
    // قراءة نافذة وضع الاختبار بقت جزء من المسار (قبل أي تخصيص رقم)،
    // والقراءة الوحيدة التانية هي المحاولة نفسها.
    expect(store.get.mock.calls.filter(([c]) => c !== "WindTestMode")).toEqual([[CHECKOUT_ATTEMPTS, input.orderId]]);
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("writes sanitized Bosta area ids to the order projection only, never into the snapshot or fingerprint", async () => {
    const ids = { bostaAreaCityId: "FceDyHXwpSYYF9zGW", bostaAreaZoneId: "z3", bostaAreaDistrictId: "d3", bostaAreaSource: "customer" };
    await run({ bostaAreaFields: ids });
    expect(docs.get(`Orders/${input.orderId}`)).toMatchObject({ bostaAreaDistrictId: "d3", bostaAreaZoneId: "z3", bostaAreaSource: "customer" });
    expect(JSON.stringify(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`))).not.toContain("bostaArea");
    // same order retried without the ids is still an identical attempt (fingerprint unchanged)
    expect((await run()).replay).toBe(true);
  });
  it("ignores malformed Bosta area ids", async () => {
    await run({ bostaAreaFields: { bostaAreaCityId: "bad", bostaAreaZoneId: "z", bostaAreaDistrictId: "d" } });
    expect(docs.get(`Orders/${input.orderId}`).bostaAreaDistrictId).toBeUndefined();
  });
  it("same key and parameters replay with no duplicate writes or jobs", async () => {
    await run(); expect((await run()).replay).toBe(true); expect(store.commit).toHaveBeenCalledTimes(1);
  });
  it("concurrent identical retries converge on one durable attempt", async () => {
    const results = await Promise.all([run(), run()]);
    expect(results.every(r => r.persisted)).toBe(true); expect(docs.size).toBe(10);
  });
  it("lost commit response is recovered by key", async () => {
    const commit = store.commit;
    store.commit = vi.fn(async w => { await commit(w); throw new Error("connection reset after commit"); });
    expect(await run()).toMatchObject({ persisted: true, replay: true }); expect(docs.size).toBe(10);
  });
  it("different parameters under the same key are rejected, never overwritten", async () => {
    await run();
    await expect(run({ formData: { ...input.formData, address: "Changed" } })).rejects.toMatchObject({ code: "CHECKOUT_ID_REUSED", status: 409 });
    expect(store.commit).toHaveBeenCalledTimes(1);
  });
  it("card submit creates the attempt only: no order, no number, no jobs", async () => {
    const result = await run({ paymentMethod: "card" });
    expect(result).toMatchObject({ status: "pending_payment" });
    expect(result.orderNumber).toBeUndefined();
    // المحاولة وحدها. لا Orders ولا عدّاد أرقام ولا مهام قبل إثبات الدفع.
    expect(docs.size).toBe(1);
    expect(docs.has(`${CHECKOUT_ATTEMPTS}/${input.orderId}`)).toBe(true);
    expect(docs.has(`Orders/${input.orderId}`)).toBe(false);
    expect(docs.has(`${ORDER_NUMBER_COLLECTION}/${ORDER_SEQUENCE_ID}`)).toBe(false);
  });
  it("configuration/storage failure is surfaced, never success", async () => {
    store.get.mockRejectedValue(new Error("not configured"));
    await expect(run()).rejects.toMatchObject({ code: "CHECKOUT_STORAGE_UNAVAILABLE", status: 503 });
    expect(store.commit).not.toHaveBeenCalled();
  });
  it("an existing legacy order collision never overwrites the old order", async () => {
    docs.set(`Orders/${input.orderId}`, { Total: 123 });
    await expect(run()).rejects.toMatchObject({ code: "CHECKOUT_CONFLICT" });
    expect(docs.get(`Orders/${input.orderId}`).Total).toBe(123); expect(docs.size).toBe(1);
  });
  it("invalid and expired quote causes zero writes", async () => {
    verify.mockResolvedValue(null);
    await expect(run()).rejects.toMatchObject({ code: "INVALID_CHECKOUT_QUOTE" });
    expect(store.get).not.toHaveBeenCalled();
  });
  it("malformed input or financials causes zero writes", async () => {
    await expect(run({ paymentMethod: "card_success" })).rejects.toMatchObject({ code: "INVALID_PAYMENT_METHOD" });
    verify.mockResolvedValue({ ...quote, total: 1 });
    await expect(run()).rejects.toMatchObject({ code: "INVALID_CHECKOUT_FINANCIALS" });
    expect(store.commit).not.toHaveBeenCalled();
  });
  it("fresh quote tokens with identical content have the same idempotency identity", async () => {
    await run(); expect((await run({ quoteToken: "a fresh signature" })).replay).toBe(true);
  });
  it("expired signatures only recover an existing identical attempt, never create", async () => {
    await run(); verify.mockImplementation(async (_token, _id, options) => options?.allowExpired ? structuredClone(quote) : null);
    expect((await run()).replay).toBe(true);
    docs.clear(); await expect(run()).rejects.toMatchObject({ code: "INVALID_CHECKOUT_QUOTE" });
  });
  it("authenticated status never exposes customer data and accepts expired signed credentials", async () => {
    await run(); const result = await readCheckoutStatus(input, { store, verify });
    expect(result).toEqual({ orderId: input.orderId, status: "confirmed", orderNumber: 1851, paymentMethod: "cod", total: 920, currency: "EGP" });
    verify.mockResolvedValue({ ...quote, customerIdentity: { email: "other@example.com", phone: "01012345678" } });
    await expect(readCheckoutStatus(input, { store, verify })).rejects.toMatchObject({ code: "CHECKOUT_CREDENTIAL_MISMATCH" });
  });
  it("shipping destination is signed and cannot be substituted after pricing", async () => {
    await expect(run({ formData: { ...input.formData, governorate: "Alexandria" } })).rejects.toMatchObject({ code: "CHECKOUT_IDENTITY_MISMATCH" });
  });
  it("requires the eligibility identity to be signed, never client-substituted", async () => {
    await expect(run({ formData: { ...input.formData, email: "other@example.com" } })).rejects.toMatchObject({ code: "CHECKOUT_IDENTITY_MISMATCH" });
    expect(store.commit).not.toHaveBeenCalled();
  });

});

describe("atomic sequential display number allocation", () => {
  const sequenceKey = "WindCheckoutEffects/order_sequence_v1";
  it("starts at 1851 and commits the private lookup, counter and snapshots together", async () => {
    expect(await run()).toMatchObject({ orderNumber: 1851 });
    expect(docs.get(`${ORDER_NUMBER_COLLECTION}/${ORDER_SEQUENCE_ID}`).lastNumber).toBe(1851);
    expect(docs.get("WindCheckoutEffects/order_number_1851")).toMatchObject({ orderId: input.orderId, orderNumber: 1851 });
    expect(docs.get(`Orders/${input.orderId}`)["Order Number"]).toBe(1851);
    expect(store.commit.mock.calls[0][0]).toHaveLength(10);
  });
  it("different concurrent attempts get distinct contiguous committed numbers", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => run({ orderId: `WIND-concurrent-${i}abcd` })));
    expect(results.map(r => r.orderNumber).sort()).toEqual([1851,1852,1853,1854,1855]);
    expect(docs.get(sequenceKey).lastNumber).toBe(1855);
    expect(new Set(results.map(r => r.orderNumber)).size).toBe(5);
  });
  it("same-attempt concurrent retries and response loss never consume another number", async () => {
    const commit = store.commit;
    store.commit = vi.fn(async writes => { await commit(writes); throw new Error("lost acknowledgement"); });
    const results = await Promise.all([run(),run(),run()]);
    expect(results.every(r => r.orderNumber === 1851)).toBe(true);
    expect(docs.get(`${ORDER_NUMBER_COLLECTION}/${ORDER_SEQUENCE_ID}`).lastNumber).toBe(1851);
    expect((await run()).orderNumber).toBe(1851);
  });
  it("a failed atomic commit consumes nothing and retry uses 1851", async () => {
    store.commit.mockRejectedValueOnce(new Error("offline"));
    await expect(run()).rejects.toMatchObject({ code: "CHECKOUT_STORAGE_UNAVAILABLE" });
    expect(docs.size).toBe(0);
    expect((await run()).orderNumber).toBe(1851);
  });
  it("a card attempt that never gets paid consumes no number", async () => {
    const result = await run({ paymentMethod: "card" });
    expect(result.orderNumber).toBeUndefined();
    docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).status = "cancelled";
    // لم يُصرف رقم للمحاولة الفاشلة، فأول طلب مدفوع يأخذ 1851.
    expect((await run({ orderId: "WIND-next-order-1234" })).orderNumber).toBe(1851);
    expect(docs.get(`${ORDER_NUMBER_COLLECTION}/${ORDER_SEQUENCE_ID}`).lastNumber).toBe(1851);
  });
  it("rejects a malformed counter instead of resetting it", async () => {
    docs.set(sequenceKey, { lastNumber: "1851" });
    await expect(run()).rejects.toMatchObject({ code: "ORDER_SEQUENCE_INVALID" });
    expect(store.commit).not.toHaveBeenCalled();
  });
  it("a reset/deleted counter cannot overwrite or silently skip an existing mapping", async () => {
    docs.set("WindCheckoutEffects/order_number_1851", { orderId: "other", orderNumber: 1851 });
    // الحد الأدنى بقى 1850، فالعداد الممسوح بيحاول 1851 اللي محجوز لفعل —
    // المهم إنه يرفض وما يكتبش حاجة، مش اسم كود الخطأ بالتحديد.
    await expect(run()).rejects.toMatchObject({
      code: expect.stringMatching(/ORDER_SEQUENCE_CONFLICT|CHECKOUT_CONFLICT/),
    });
    expect(docs.size).toBe(1);
    expect(docs.has(`${ORDER_NUMBER_COLLECTION}/${ORDER_SEQUENCE_ID}`)).toBe(false);
  });
  it("replays a pre-numbered-era canonical attempt without backfilling or counter writes", async () => {
    await run(); delete docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).orderNumber;
    const count = store.commit.mock.calls.length;
    expect((await run()).orderNumber).toBeUndefined();
    expect(store.commit).toHaveBeenCalledTimes(count);
  });
});
it('retains the same display number through a fresh server instance/deploy', async () => {
  await run();
  const freshStore = { ...store };
  const result = await persistVerifiedCheckout({ ...input, orderId: 'WIND-next-deploy-123' }, { store: freshStore, verify });
  expect(result.orderNumber).toBe(1852);
});
it('a pending card attempt has no number in status or replay; the number appears when payment creates the order', async () => {
  await run({ paymentMethod: 'card' });
  expect((await run({ paymentMethod: 'card' })).orderNumber).toBeUndefined();
  const status = await readCheckoutStatus(input, { store, verify });
  expect(status).toMatchObject({ orderId: input.orderId, status: 'pending_payment' });
  expect(status.orderNumber).toBeUndefined();
  // الرقم يُصرف في نقطة الإنشاء الوحيدة (durablePaidOrder) بعد إثبات الدفع.
  const { ensurePaidOrder } = await import("@/lib/durablePaidOrder");
  const paid = await ensurePaidOrder({ orderId: input.orderId, transactionId: "tx-card-1", store });
  expect(paid).toMatchObject({ ok: true, orderNumber: 1851 });
  expect(await readCheckoutStatus(input, { store, verify })).toMatchObject({ status: 'paid', orderNumber: 1851 });
});
it('never increments on conflicting payload reuse of an attempt ID', async () => {
  await run();
  await expect(run({ formData: { ...input.formData, address: 'changed' } })).rejects.toMatchObject({ code: 'CHECKOUT_ID_REUSED' });
  expect(docs.get('WindCheckoutEffects/order_sequence_v1').lastNumber).toBe(1851);
});

it("counter contention fails after bounded retries, without creating this attempt", async () => {
  store.commit = vi.fn(async () => {
    const key = "WindCheckoutEffects/order_sequence_v1";
    docs.set(key, { lastNumber: (docs.get(key)?.lastNumber || 1850) + 1 });
    versions.set(key, String(++serial));
    throw Object.assign(new Error("contending writer"), { code: "ORDER_WRITE_CONFLICT" });
  });
  await expect(run()).rejects.toMatchObject({
    code: expect.stringMatching(
      /CHECKOUT_CONFLICT|ORDER_SEQUENCE_CONFLICT|ORDER_SEQUENCE_INVALID/,
    ),
  });
  expect(store.commit).toHaveBeenCalledTimes(8);
  expect(docs.has(`${CHECKOUT_ATTEMPTS}/${input.orderId}`)).toBe(false);
  expect(docs.has(`Orders/${input.orderId}`)).toBe(false);
});

describe("تعليم مسودة السلة المؤجّلة بعد نجاح الطلب", () => {
  const DRAFT_ID = "WIND-A-11111111-2222-4333-8444-555555555555";
  const ATTEMPT_ID = "WIND-D-11111111-2222-4333-8444-555555555555";

  it("المسودة تُعلَّم converted بعد نجاح الطلب", async () => {
    docs.set(`Orders/${DRAFT_ID}`, { Name: DRAFT_ID, "Financial Status": "abandoned", attemptOrderId: ATTEMPT_ID });
    versions.set(`Orders/${DRAFT_ID}`, "dv1");

    const result = await persistVerifiedCheckout({ ...input, orderId: ATTEMPT_ID }, { store, verify, now: () => new Date("2026-11-23T14:00:00Z") });

    expect(result).toMatchObject({ persisted: true, replay: false });
    expect(docs.get(`Orders/${DRAFT_ID}`)).toMatchObject({ "Financial Status": "converted" });
    expect(docs.get(`Orders/${ATTEMPT_ID}`)).toMatchObject({ Name: ATTEMPT_ID });
  });

  it("فشل التعليم لا يفشل الطلب ولا يرجعه", async () => {
    docs.set(`Orders/${DRAFT_ID}`, { Name: DRAFT_ID, "Financial Status": "abandoned", attemptOrderId: ATTEMPT_ID });
    versions.set(`Orders/${DRAFT_ID}`, "dv1");
    const realCommit = store.commit.getMockImplementation();
    store.commit = vi.fn(async (writes) => {
      if (writes.some((w) => w.id === DRAFT_ID)) throw Object.assign(new Error("down"), { code: "ORDER_STORAGE_UNAVAILABLE" });
      return realCommit(writes);
    });

    const result = await persistVerifiedCheckout({ ...input, orderId: ATTEMPT_ID }, { store, verify, now: () => new Date("2026-11-23T14:00:00Z") });

    expect(result).toMatchObject({ persisted: true, status: "confirmed" });
    expect(docs.get(`Orders/${ATTEMPT_ID}`)).toMatchObject({ Name: ATTEMPT_ID });
    // المسودة بقيت كما هي — التعليم لم يقع، والطلب سليم.
    expect(docs.get(`Orders/${DRAFT_ID}`)).toMatchObject({ "Financial Status": "abandoned" });
  });

  it("بلا مسودة: لا كتابة إضافية ولا خطأ", async () => {
    const result = await persistVerifiedCheckout({ ...input, orderId: ATTEMPT_ID }, { store, verify, now: () => new Date("2026-11-23T14:00:00Z") });
    expect(result.persisted).toBe(true);
    expect(store.commit).toHaveBeenCalledTimes(1);
  });
});

describe("الرجوع من بوابة الكارت", () => {
  const attempt = () => docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`);

  it("يقدر يختار الدفع عند الاستلام: طلب واحد برقم واحد", async () => {
    await run({ paymentMethod: "card" });
    expect(await run()).toMatchObject({ persisted: true, replay: false, status: "confirmed", paymentMethod: "cod" });
    expect(attempt()).toMatchObject({ paymentMethod: "cod", status: "confirmed" });
    expect([...docs.keys()].filter((key) => key.startsWith("Orders/"))).toEqual([`Orders/${input.orderId}`]);
  });

  it("يقدر يعدّل بياناته ويعيد المحاولة بالكارت", async () => {
    await run({ paymentMethod: "card" });
    await run({ paymentMethod: "card", formData: { ...input.formData, address: "Changed" } });
    expect(attempt().customer.address).toBe("Changed");
    expect(docs.has(`Orders/${input.orderId}`)).toBe(false);
  });

  it("نجاح متأخر للكارت بعد COD لا ينشئ طلبًا ثانيًا ولا يعلّمه مدفوعًا", async () => {
    await run({ paymentMethod: "card" });
    await run();
    const { ensurePaidOrder } = await import("@/lib/durablePaidOrder");
    expect(await ensurePaidOrder({ orderId: input.orderId, transactionId: "late", store })).toMatchObject({ ok: false, reason: "PAYMENT_METHOD_MISMATCH" });
    expect(docs.get(`Orders/${input.orderId}`)["Financial Status"]).toBe("pending");
  });

  it("محاولة مدفوعة لا تُستبدل", async () => {
    await run({ paymentMethod: "card" });
    attempt().status = "paid";
    await expect(run()).rejects.toMatchObject({ code: "CHECKOUT_ID_REUSED" });
  });
});

describe("ربط الطلب بحساب جوجل", () => {
  it("يُكتب على الطلب ولا يغيّر بصمة المحاولة", async () => {
    await run({ accountGoogleSub: "123456" });
    expect(docs.get(`Orders/${input.orderId}`).accountGoogleSub).toBe("123456");
    await expect(run()).resolves.toMatchObject({ replay: true });
  });
});
