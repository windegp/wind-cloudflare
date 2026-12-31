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

  it("تحذف الحقول الغائبة بدل ما تبعت hash لقيمة فاضية", async () => {
    const bare = attempt({ customer: { email: "", phone: "", firstName: "", lastName: "", city: "", governorate: "", postalCode: "" }, meta: {} });
    const { data } = await buildSiteOrderPurchasePayload(bare);
    const user = data[0].user_data;
    for (const key of ["em", "ph", "fn", "ln", "ct", "st", "zp", "fbp", "fbc"]) expect(user[key]).toBeUndefined();
    expect(user.country).toBe(await sha256("eg"));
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
    await run({ meta: { fbp: "fb.1.1.abc", fbc: "fb.1.2.def" } });
    expect(store.commit).toHaveBeenCalledTimes(1);
    const keys = [...docs.keys()];
    expect(keys).toContain(`Orders/${input.orderId}`);
    expect(keys).toContain(`WindCheckoutOutbox/${input.orderId}.meta_purchase`);
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).meta).toEqual({ fbp: "fb.1.1.abc", fbc: "fb.1.2.def" });
    expect(docs.get(`WindCheckoutOutbox/${input.orderId}.meta_purchase`)).toMatchObject({ type: "meta_purchase", state: "pending", attempts: 0 });
  });

  it("الطلب التجريبي ما بيدخلش ميتا: مفيش مهمة", async () => {
    await persistVerifiedCheckout(input, { store, verify: async () => structuredClone(quote), isManualTestOrder: true });
    expect([...docs.keys()].some((key) => key.endsWith(".meta_purchase"))).toBe(false);
  });

  it("إرسال البطاقة يحفظ الكوكيز على المحاولة وبلا مهام", async () => {
    await run({ paymentMethod: "card", meta: { fbp: "fb.1.1.abc" } });
    expect([...docs.keys()].some((key) => key.endsWith(".meta_purchase"))).toBe(false);
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).meta).toEqual({ fbp: "fb.1.1.abc" });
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
