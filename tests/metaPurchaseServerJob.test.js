// Purchase من السيرفر: الطلب المخزّن هو مصدر القيمة والحالة، والـ event_id
// هو نفسه اللي المتصفح و/api/fb-track بيستخدموه، فميتا تدمج النسختين.
// الاختبارات هنا تغطي: بناء الحمولة من المستند، مهمة الـ outbox في نفس الـcommit،
// الطلب التجريبي، فشل ميتا، تكرار التشغيل، وإعادة تشغيل الـ worker.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/kashierOrderLookup", async (importOriginal) => ({
  ...(await importOriginal()),
  lookupKashierOrder: vi.fn(async () => ({ outcome: "failed" })),
}));

import { persistVerifiedCheckout, CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { processCheckoutJob } from "@/lib/checkoutOutbox";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { buildSiteOrderPurchasePayload } from "@/lib/metaPurchaseEvent";
import { getCatalogId } from "@/lib/catalogId";
import { ORDER_OUTBOX_TYPES, orderOutboxJobIds, runOrderOutboxInline } from "@/lib/checkoutInlineOutbox";
import { ensurePaidOrder } from "@/lib/durablePaidOrder";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
const JOB = `WindCheckoutOutbox/${ORDER}.meta_purchase`;

const sha256 = async (text) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

const attempt = (over = {}) => ({
  schemaVersion: 1, orderId: ORDER, paymentMethod: "card", status: "paid",
  customer: {
    email: "Buyer@Example.com", phone: "01055351494", firstName: "إسلام", lastName: "عبدالحكيم",
    address: "شارع", city: "الْإِسْكَنْدَرِيَّة", governorate: "الإسكندرية", postalCode: "11511",
  },
  financials: {
    subtotal: 370, discount: 0, shipping: 0, total: 370, currency: "EGP",
    lineItems: [{ productId: "P1", productHandle: "shirt", selectedColor: "red", price: 370, quantity: 1 }],
  },
  meta: { fbp: "fb.1.1700000000000.111", fbc: "fb.1.1700000000000.222" },
  ...over,
});

// ── بناء الحمولة ────────────────────────────────────────────────────────────
describe("حمولة Purchase من المستند المخزّن", () => {
  it("تأخذ القيمة والعملة والمحتوى من المستند، بنفس event_id المتصفح", async () => {
    const { data } = await buildSiteOrderPurchasePayload(attempt(), { now: () => 1_700_000_000_000 });
    const event = data[0];
    expect(event.event_name).toBe("Purchase");
    expect(event.event_id).toBe(`Purchase-${ORDER}`);
    expect(event.action_source).toBe("website");
    expect(event.event_time).toBe(1_700_000_000);
    expect(event.event_source_url).toContain(ORDER);
    expect(event.custom_data).toMatchObject({ value: 370, currency: "EGP", order_id: ORDER, content_type: "product", num_items: 1 });
    expect(event.custom_data.content_ids).toEqual([getCatalogId("shirt", "red")]);
  });

  it("تجزّئ حقول العميل وتنبّه الكوكيز المحفوظة، بلا نص صريح", async () => {
    const { data } = await buildSiteOrderPurchasePayload(attempt());
    const user = data[0].user_data;
    expect(user.fbp).toBe("fb.1.1700000000000.111");
    expect(user.fbc).toBe("fb.1.1700000000000.222");
    expect(user.em).toBe(await sha256("buyer@example.com"));
    expect(user.ph).toBe(await sha256("201055351494"));
    expect(user.ct).toBe(await sha256("الإسكندرية"));
    expect(user.st).toBe(await sha256("الإسكندرية"));
    expect(user.zp).toBe(await sha256("11511"));
    expect(user.country).toBe(await sha256("eg"));
    const wire = JSON.stringify(data);
    for (const raw of ["Buyer@Example.com", "01055351494", "إسلام", "11511", "الإسكندرية"]) {
      expect(wire).not.toContain(raw);
    }
  });

  it("كوكي مشوهة أو غير صالحة الشكل لا تُخزَّن ولا توقف شيئًا", async () => {
    const { sanitizeMetaCookies } = await import("@/lib/durableCheckout");
    expect(sanitizeMetaCookies({ fbp: "%E0%A4%A", fbc: "not-a-cookie" })).toBeNull();
    expect(sanitizeMetaCookies({ fbp: "fb.1.1700000000000.111", fbc: "%zz" })).toEqual({ fbp: "fb.1.1700000000000.111" });
    expect(sanitizeMetaCookies({ fbp: "fb.1.1700000000000." + "x".repeat(80) })).toBeNull();
    expect(sanitizeMetaCookies({ sourceUrl: "https://evil.example/checkout" })).toBeNull();
    expect(sanitizeMetaCookies({ sourceUrl: "javascript:alert(1)" })).toBeNull();
    expect(sanitizeMetaCookies({ sourceUrl: "https://windeg.com/checkout?step=1" })).toEqual({ sourceUrl: "https://windeg.com/checkout?step=1" });
  });

  it("event_source_url يعكس مصدر التحويل المحفوظ، وليس thank-you ثابتًا", async () => {
    const withSource = attempt({ meta: { sourceUrl: "https://windeg.com/checkout" } });
    expect((await buildSiteOrderPurchasePayload(withSource)).data[0].event_source_url)
      .toBe(`https://windeg.com/checkout?orderId=${encodeURIComponent(ORDER)}`);
    const without = attempt({ meta: {} });
    expect((await buildSiteOrderPurchasePayload(without)).data[0].event_source_url)
      .toBe(`https://windeg.com/checkout?orderId=${encodeURIComponent(ORDER)}`);
  });

  it("orderId يتحط في الـ query حتى مع query أو #fragment موجودين", async () => {
    const cases = [
      ["https://windeg.com/checkout?step=2", `https://windeg.com/checkout?step=2&orderId=${encodeURIComponent(ORDER)}`],
      ["https://windeg.com/checkout#payment", `https://windeg.com/checkout?orderId=${encodeURIComponent(ORDER)}#payment`],
      ["https://windeg.com/checkout?step=2#payment", `https://windeg.com/checkout?step=2&orderId=${encodeURIComponent(ORDER)}#payment`],
    ];
    for (const [source, expected] of cases) {
      const { data } = await buildSiteOrderPurchasePayload(attempt({ meta: { sourceUrl: source } }));
      expect(data[0].event_source_url).toBe(expected);
      // البارامتر جوّه الـ query مش جوّه الـ fragment.
      const parsed = new URL(data[0].event_source_url);
      expect(parsed.searchParams.get("orderId")).toBe(ORDER);
      expect(parsed.hash).toBe(new URL(source).hash);
    }
  });

  it("تحذف الحقول الغائبة بدل ما تبعت hash لقيمة فاضية", async () => {
    const bare = attempt({ customer: { email: "", phone: "", firstName: "", lastName: "", city: "", governorate: "", postalCode: "" }, meta: {} });
    const { data } = await buildSiteOrderPurchasePayload(bare);
    const user = data[0].user_data;
    for (const key of ["em", "ph", "fn", "ln", "ct", "st", "zp", "fbp", "fbc"]) expect(user[key]).toBeUndefined();
    expect(user.country).toBe(await sha256("eg"));
  });
});

// ── مسار الشيك آوت مع كوكي مشوهة ────────────────────────────────────────────
describe("كوكي ميتا مشوهة لا توقف الشيك آوت", () => {
  it("الطلب بيترفض لسبب حقيقي (بيانات ناقصة) مش بخطأ من قراءة الكوكي", async () => {
    process.env.CHECKOUT_DURABLE_ENABLED = "true";
    process.env.FIREBASE_PROJECT_ID = "wind-reviews";
    process.env.FIREBASE_CLIENT_EMAIL = "test@example.com";
    process.env.FIREBASE_PRIVATE_KEY = "test-key";
    const { POST } = await import("@/app/api/checkout-attempt/route");
    const response = await POST(new Request("https://windeg.com/api/checkout-attempt", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: "_fbp=%E0%A4%A; _fbc=%%%; other=1" },
      body: "{}",
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_CHECKOUT_ID");
  });
});

// ── مهمة الـ outbox عند الإنشاء ──────────────────────────────────────────────
describe("مهمة meta_purchase في نفس commit الطلب", () => {
  const quote = {
    subtotal: 1000, discount: 150, shipping: 70, total: 920,
    cartItems: [{ id: "A", qty: 1 }], lineItems: [{ productId: "A", price: 1000, quantity: 1 }],
    discountLines: [{ source: "first_order", amount: 150, label: "خصم" }],
    customerIdentity: { email: "new@example.com", phone: "01012345678", governorate: "Cairo" },
  };
  const input = {
    orderId: "WIND-reliability-123", paymentMethod: "cod", quoteToken: "signed",
    formData: { email: "new@example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo", postalCode: "11511" },
  };
  let docs, store, versions, serial;

  beforeEach(() => {
    docs = new Map(); versions = new Map(); serial = 0;
    store = {
      get: vi.fn(async (c, id) => (docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) || "seed" } : null)),
      query: vi.fn(async () => []),
      commit: vi.fn(async (writes) => {
        if (writes.some((w) => (w.create && docs.has(`${w.collection}/${w.id}`)) || (w.version && versions.get(`${w.collection}/${w.id}`) !== w.version))) {
          throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        }
        serial += 1;
        for (const w of writes) {
          const key = `${w.collection}/${w.id}`;
          docs.set(key, w.merge && docs.has(key) ? { ...docs.get(key), ...structuredClone(w.data) } : structuredClone(w.data));
          versions.set(key, String(serial));
        }
      }),
    };
  });

  const run = (over = {}) => persistVerifiedCheckout(
    { ...input, ...over },
    { store, verify: async () => structuredClone(quote), now: () => new Date("2026-11-23T14:00:00Z") }
  );

  it("COD: الأوردر والمهمة في كتابة واحدة، والكوكيز محفوظة على المحاولة", async () => {
    await run({ meta: { fbp: "fb.1.1700000000000.111", fbc: "fb.1.1700000000000.222" } });
    expect(store.commit).toHaveBeenCalledTimes(1);
    const keys = [...docs.keys()];
    expect(keys).toContain(`Orders/${input.orderId}`);
    expect(keys).toContain(`WindCheckoutOutbox/${input.orderId}.meta_purchase`);
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).meta).toEqual({ fbp: "fb.1.1700000000000.111", fbc: "fb.1.1700000000000.222" });
    expect(docs.get(`WindCheckoutOutbox/${input.orderId}.meta_purchase`)).toMatchObject({ type: "meta_purchase", state: "pending", attempts: 0 });
  });

  it("الطلب التجريبي ما بيدخلش ميتا: مفيش مهمة", async () => {
    await persistVerifiedCheckout(input, { store, verify: async () => structuredClone(quote), isManualTestOrder: true });
    expect([...docs.keys()].some((key) => key.endsWith(".meta_purchase"))).toBe(false);
  });

  it("إرسال البطاقة يحفظ الكوكيز على المحاولة وبلا مهام", async () => {
    await run({ paymentMethod: "card", meta: { fbp: "fb.1.1700000000000.111" } });
    expect([...docs.keys()].some((key) => key.endsWith(".meta_purchase"))).toBe(false);
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).meta).toEqual({ fbp: "fb.1.1700000000000.111" });
  });

  it("إعادة الإرسال بنفس المعرّف لا تنشئ مهمة ثانية", async () => {
    await run();
    await run();
    expect([...docs.keys()].filter((key) => key.endsWith(".meta_purchase"))).toHaveLength(1);
  });
});

// ── المعالج والـ worker ─────────────────────────────────────────────────────
describe("معالج meta_purchase والـ outbox", () => {
  let docs, versions, serial, store, fetchMock, clock;

  const seed = (key, data) => { docs.set(key, structuredClone(data)); versions.set(key, String(++serial)); };

  beforeEach(() => {
    docs = new Map(); versions = new Map(); serial = 0; clock = Date.parse("2026-11-23T14:00:00Z");
    store = {
      get: vi.fn(async (c, id) => (docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) } : null)),
      query: vi.fn(async () => []),
      commit: vi.fn(async (writes) => {
        for (const w of writes) if (versions.get(`${w.collection}/${w.id}`) !== w.version) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        serial += 1;
        for (const w of writes) {
          const key = `${w.collection}/${w.id}`;
          docs.set(key, { ...docs.get(key), ...structuredClone(w.data) });
          versions.set(key, String(serial));
        }
      }),
    };
    seed(`WindCheckoutAttempts/${ORDER}`, attempt());
    seed(`WindCheckoutOutbox/${ORDER}.meta_purchase`, {
      schemaVersion: 1, orderId: ORDER, type: "meta_purchase", state: "pending", attempts: 0,
      createdAt: new Date(clock).toISOString(), nextAttemptAt: new Date(clock).toISOString(),
    });
    process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "trace-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  const run = (id = `${ORDER}.meta_purchase`) => processCheckoutJob(id, { store, handlers: checkoutDeliveryHandlers({ store }), now: () => new Date(clock) });
  const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

  it("يبعت مرة واحدة بالقيمة المخزّنة ويسجّل المعرّف", async () => {
    expect((await run()).state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const event = sentBody().data[0];
    expect(event.event_id).toBe(`Purchase-${ORDER}`);
    expect(event.custom_data.value).toBe(370);
    expect(event.user_data.fbp).toBe("fb.1.1700000000000.111");
    expect(docs.get(`WindCheckoutOutbox/${ORDER}.meta_purchase`)).toMatchObject({ state: "done", providerId: "trace-1" });
    // إعادة تشغيل الـ worker: لا إرسال ثانٍ.
    expect((await run()).state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("الطلب التجريبي لا يُرسل ولو كانت المهمة موجودة", async () => {
    docs.set(`Orders/${ORDER}`, { Name: ORDER, isTest: true });
    expect((await run()).state).toBe("done");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("فشل ميتا يخلّي المهمة retry ثم تنجح بعد المحاولة التالية", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    expect((await run()).state).toBe("retry");
    expect(docs.get(`WindCheckoutOutbox/${ORDER}.meta_purchase`).state).toBe("retry");
    clock += 31000;
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "t2" }), { status: 200 }));
    expect((await run()).state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(3); // محاولتان في النداء الأول (retry داخلي) + نجاح
  });

  it("محاولة غير مؤكدة لا تبعث شيئًا", async () => {
    docs.get(`WindCheckoutAttempts/${ORDER}`).status = "pending_payment";
    expect((await run()).state).toBe("retry");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lease عند عامل آخر يعني تخطي، فلا إرسال مكرر بعد إعادة التشغيل", async () => {
    Object.assign(docs.get(`WindCheckoutOutbox/${ORDER}.meta_purchase`), {
      state: "processing", leaseToken: "other-worker", leaseUntil: new Date(clock + 60000).toISOString(),
    });
    expect((await run()).state).toBe("processing");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("غياب توكن ميتا لا يحوّل المهمة إلى done", async () => {
    delete process.env.FB_CONVERSIONS_TOKEN;
    expect((await run()).state).toBe("retry");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(docs.get(`WindCheckoutOutbox/${ORDER}.meta_purchase`).state).toBe("retry");
  });

  it("مستند محاولة غير صالح: فشل معلن، لا نجاح صامت", async () => {
    docs.set(`WindCheckoutAttempts/${ORDER}`, { status: "confirmed" }); // بلا orderId ولا financials
    expect((await run()).state).toBe("retry");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("تأخر الـ worker: event_time يفضل وقت الشراء المحفوظ", async () => {
    const purchaseMs = Date.now() - 2 * 60 * 60 * 1000; // الطلب اتعمل قبل ساعتين
    docs.get(`WindCheckoutAttempts/${ORDER}`).createdAt = new Date(purchaseMs).toISOString();
    await run();
    const sent = sentBody().data[0].event_time;
    expect(Math.abs(sent - Math.floor(purchaseMs / 1000))).toBeLessThanOrEqual(2);
  });

  it("وقت شراء في المستقبل (ساعة مقدَّمة) ما بيتبعتش كـ event_time", async () => {
    const futureMs = Date.now() + 3 * 60 * 60 * 1000;
    docs.get(`WindCheckoutAttempts/${ORDER}`).createdAt = new Date(futureMs).toISOString();
    await run();
    const sent = sentBody().data[0].event_time;
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(Math.abs(sent - nowSeconds)).toBeLessThanOrEqual(2);
    expect(sent).toBeLessThan(Math.floor(futureMs / 1000));
  });

  it("الكارت يستخدم paidAt مش وقت الـ worker", async () => {
    const record = docs.get(`WindCheckoutAttempts/${ORDER}`);
    const paidMs = Date.now() - 60 * 60 * 1000;
    record.paidAt = new Date(paidMs).toISOString();
    record.createdAt = new Date(paidMs - 60 * 60 * 1000).toISOString();
    await run();
    const sent = sentBody().data[0].event_time;
    expect(Math.abs(sent - Math.floor(paidMs / 1000))).toBeLessThanOrEqual(2);
  });

  it("ميتا قبلت الحدث وضاع تسجيل done: إعادة المحاولة بنفس event_id", async () => {
    const commit = store.commit;
    let completionWrites = 0;
    store.commit = vi.fn(async (writes) => {
      // الفشل مرة واحدة فقط على كتابة الإكمال بعد نجاح الإرسال.
      if (writes.some((w) => w.collection === "WindCheckoutOutbox") && ++completionWrites === 2) {
        throw new Error("connection reset after send");
      }
      return commit(writes);
    });
    await expect(run()).rejects.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clock += 6 * 60 * 1000;
    expect((await run()).state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const ids = fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).data[0].event_id);
    expect(ids).toEqual([`Purchase-${ORDER}`, `Purchase-${ORDER}`]);
  });

  it("الطلب غير المدفوع للبطاقة يبقى محفوظًا: لا إرسال قبل الدفع", async () => {
    docs.get(`WindCheckoutAttempts/${ORDER}`).status = "pending_payment";
    await run();
    expect(fetchMock).not.toHaveBeenCalled();
    docs.get(`WindCheckoutAttempts/${ORDER}`).status = "paid";
    clock += 6 * 60 * 1000;
    expect((await run()).state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ── من الإنشاء لحد التنفيذ الفعلي ───────────────────────────────────────────
describe("المهمة بتتنفّذ فعلاً من المنفّذ الفوري", () => {
  const quote = {
    subtotal: 1000, discount: 150, shipping: 70, total: 920,
    cartItems: [{ id: "A", qty: 1 }], lineItems: [{ productId: "A", price: 1000, quantity: 1 }],
    discountLines: [], customerIdentity: { email: "new@example.com", phone: "01012345678", governorate: "Cairo" },
  };
  const input = {
    orderId: "WIND-inline-123", paymentMethod: "cod", quoteToken: "signed",
    formData: { email: "new@example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo", postalCode: "11511" },
  };
  let docs, versions, serial, store, fetchMock;

  beforeEach(() => {
    docs = new Map(); versions = new Map(); serial = 0;
    store = {
      get: vi.fn(async (c, id) => (docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) || "seed" } : null)),
      query: vi.fn(async () => []),
      listDue: vi.fn(async () => []),
      commit: vi.fn(async (writes) => {
        if (writes.some((w) => (w.create && docs.has(`${w.collection}/${w.id}`)) || (w.version && versions.get(`${w.collection}/${w.id}`) !== w.version))) {
          throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        }
        serial += 1;
        for (const w of writes) {
          const key = `${w.collection}/${w.id}`;
          docs.set(key, w.merge && docs.has(key) ? { ...docs.get(key), ...structuredClone(w.data) } : structuredClone(w.data));
          versions.set(key, String(serial));
        }
      }),
    };
    process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "t-inline" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  const onlyMeta = () => ({ meta_purchase: checkoutDeliveryHandlers({ store }).meta_purchase });

  it("COD: runOrderOutboxInline ينفّذ meta_purchase بعد الحفظ مباشرة", async () => {
    await persistVerifiedCheckout({ ...input, meta: { fbp: "fb.1.1700000000000.111" } }, { store, verify: async () => structuredClone(quote), now: () => new Date() });
    const results = await runOrderOutboxInline({ orderId: input.orderId, store, handlers: onlyMeta(), now: () => new Date() });
    expect(results[`${input.orderId}.meta_purchase`]).toMatchObject({ state: "done" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const event = JSON.parse(fetchMock.mock.calls[0][1].body).data[0];
    expect(event.event_id).toBe(`Purchase-${input.orderId}`);
    expect(event.custom_data.value).toBe(920);
  });

  it("الكارت: ensurePaidOrder ثم runOrderOutboxInline ينفّذ meta_purchase", async () => {
    const orderId = "WIND-D-99999999-8888-4777-8666-555555555555";
    docs.set(`WindCheckoutAttempts/${orderId}`, {
      schemaVersion: 1, orderId, paymentMethod: "card", status: "pending_payment",
      customer: { email: "c@example.com", phone: "01055351494", firstName: "C", lastName: "D", address: "A", city: "Cairo", governorate: "Cairo", postalCode: "11511" },
      financials: { subtotal: 370, discount: 0, shipping: 0, total: 370, currency: "EGP", lineItems: [{ productId: "P", price: 370, quantity: 1 }], discountLines: [] },
      meta: { fbp: "fb.1.1700000000000.111" },
    });
    versions.set(`WindCheckoutAttempts/${orderId}`, "seed");
    const applied = await ensurePaidOrder({ orderId, transactionId: "tx-9", store, now: () => new Date() });
    expect(applied?.ok).toBe(true);
    const results = await runOrderOutboxInline({ orderId, store, handlers: onlyMeta(), now: () => new Date() });
    expect(results[`${orderId}.meta_purchase`]).toMatchObject({ state: "done" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).data[0].event_id).toBe(`Purchase-${orderId}`);
  });

  it("كارت تجريبي: العلامة تعيش من المحاولة للإسقاط، وmeta_purchase ما بيبعتش", async () => {
    const orderId = "WIND-D-77777777-6666-4555-8444-333333333333";
    // محاولة كارت تجريبية: نفس المسار اللي بيعمل علامة الطلب التجريبي.
    await persistVerifiedCheckout(
      { orderId, paymentMethod: "card", quoteToken: "signed", formData: input.formData, meta: { fbp: "fb.1.1700000000000.111" } },
      { store, verify: async () => structuredClone(quote), now: () => new Date(), isManualTestOrder: true }
    );
    expect(docs.get(`WindCheckoutAttempts/${orderId}`).isTest).toBe(true);
    expect(docs.has(`WindCheckoutOutbox/${orderId}.meta_purchase`)).toBe(false);

    const applied = await ensurePaidOrder({ orderId, transactionId: "tx-test", store, now: () => new Date() });
    expect(applied?.ok).toBe(true);
    // العلامة فاضلة بعد الدفع، في المحاولة وفي إسقاط Orders.
    expect(docs.get(`WindCheckoutAttempts/${orderId}`).isTest).toBe(true);
    expect(docs.get(`Orders/${orderId}`).isTest).toBe(true);

    const results = await runOrderOutboxInline({ orderId, store, handlers: onlyMeta(), now: () => new Date() });
    expect(results[`${orderId}.meta_purchase`]).toMatchObject({ state: "done" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("كارت عادي: نفس المسار بيبعت Purchase فعلًا", async () => {
    const orderId = "WIND-D-55555555-4444-4333-8222-111111111111";
    await persistVerifiedCheckout(
      { orderId, paymentMethod: "card", quoteToken: "signed", formData: input.formData, meta: { fbp: "fb.1.1700000000000.111" } },
      { store, verify: async () => structuredClone(quote), now: () => new Date() }
    );
    expect(docs.get(`WindCheckoutAttempts/${orderId}`).isTest).toBeUndefined();
    const applied = await ensurePaidOrder({ orderId, transactionId: "tx-real", store, now: () => new Date() });
    expect(applied?.ok).toBe(true);
    expect(docs.get(`Orders/${orderId}`).isTest).toBeUndefined();
    const results = await runOrderOutboxInline({ orderId, store, handlers: onlyMeta(), now: () => new Date() });
    expect(results[`${orderId}.meta_purchase`]).toMatchObject({ state: "done" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("كل نوع مهمة بيتكتب لازم يكون معروف للمنفّذ الفوري — حارس ضد نفس الغلطة", async () => {
    await persistVerifiedCheckout({ ...input, orderId: "WIND-inline-456" }, { store, verify: async () => structuredClone(quote), now: () => new Date() });
    const written = [...docs.keys()].filter((key) => key.startsWith("WindCheckoutOutbox/")).map((key) => docs.get(key).type);
    expect(written.length).toBeGreaterThan(0);
    for (const type of written) {
      expect(ORDER_OUTBOX_TYPES).toContain(type);
      expect(orderOutboxJobIds("WIND-inline-456")).toContain(`WIND-inline-456.${type}`);
    }
    expect(ORDER_OUTBOX_TYPES).toContain("meta_purchase");
  });
});
