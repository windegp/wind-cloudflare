// Purchase ليه مُرسل سيرفري واحد بس: مهمة الـoutbox (`meta_purchase`).
// البكسل بيبعت نسخة المتصفح، والمهمة بتبعت النسخة السيرفرية بنفس event_id.
// أي إرسال CAPI تاني لنفس الطلب (زي /api/fb-track من صفحات الشيك آوت) بيتحسب
// عند ميتا كشراء منفصل، لأن ميتا ما بتقارنش سيرفر بسيرفر.
//
// الاختبارات هنا بتغطي: تطابق eventID و event_id حرفيًا، إن البكسل متزامنة
// وبلا جزء سيرفري، إن بقية أحداث fbTrack ما اتغيرتش، حفظ بيانات المطابقة على
// المحاولة وقت الإنشاء (مش وقت الـoutbox)، تمريرها للحمولة، ثبات هوية الحدث
// مع إعادة المحاولة، وإن غياب IP/UA أو فشل ميتا ما بيمنعش الإرسال ولا بيأثر
// على الطلب أو التسليم.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/kashierOrderLookup", async (importOriginal) => ({
  ...(await importOriginal()),
  lookupKashierOrder: vi.fn(async () => ({ outcome: "failed" })),
}));
vi.mock("@/lib/apiGuards", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/accountEventData", async (importOriginal) => ({
  ...(await importOriginal()),
  readAccountEventData: vi.fn(async () => null),
}));

import { fbPixel } from "@/lib/fbTrack";
import { buildSiteOrderPurchasePayload, sendSiteOrderPurchase } from "@/lib/metaPurchaseEvent";
import { persistVerifiedCheckout, sanitizeMetaCookies, CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { processCheckoutJob } from "@/lib/checkoutOutbox";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { POST as fbTrackPOST } from "@/app/api/fb-track/route";

const ORDER = "WIND-D-99999999-8888-4777-8666-555555555555";
const JOB_ID = `${ORDER}.meta_purchase`;
const JOB = `WindCheckoutOutbox/${JOB_ID}`;
const src = (path) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");

const sha256 = async (text) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

const attempt = (over = {}) => ({
  schemaVersion: 1, orderId: ORDER, paymentMethod: "cod", status: "confirmed",
  createdAt: "2026-12-31T22:28:18.434Z",
  customer: {
    email: "Buyer@Example.com", phone: "01055351494", firstName: "إسلام", lastName: "عبدالحكيم",
    address: "شارع", city: "الإسكندرية", governorate: "الإسكندرية", postalCode: "11511",
  },
  financials: {
    subtotal: 370, discount: 0, shipping: 0, total: 370, currency: "EGP",
    lineItems: [{ productId: "P1", productHandle: "shirt", selectedColor: "red", price: 370, quantity: 1 }],
  },
  meta: {
    fbp: "fb.1.1700000000000.111", fbc: "fb.1.1700000000000.222",
    ip: "197.51.10.7", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
  },
  ...over,
});

// ── بكسل واحد + نسخة سيرفرية واحدة ─────────────────────────────────────────
describe("تطابق eventID في البكسل مع event_id في المهمة", () => {
  it("نفس السلسلة حرفيًا، لا اشتقاق ولا بادئة مختلفة", async () => {
    const fbq = vi.fn();
    vi.stubGlobal("window", { fbq });
    fbPixel("Purchase", { value: 370, currency: "EGP", order_id: ORDER }, `Purchase-${ORDER}`);
    expect(fbq).toHaveBeenCalledTimes(1);
    const [command, name, params, options] = fbq.mock.calls[0];
    expect(command).toBe("track");
    expect(name).toBe("Purchase");
    expect(options).toEqual({ eventID: `Purchase-${ORDER}` });
    expect(params).toMatchObject({ value: 370, currency: "EGP", order_id: ORDER });

    const { data } = await buildSiteOrderPurchasePayload(attempt(), { now: () => 1_700_000_000_000 });
    expect(data[0].event_id).toBe(options.eventID);
  });

  it("البكسل متزامنة: بتطلع قبل أول await وقبل أي تنقّل", () => {
    const fbq = vi.fn();
    const sendBeacon = vi.fn(() => true);
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("window", { fbq });
    vi.stubGlobal("navigator", { sendBeacon });
    vi.stubGlobal("fetch", fetchSpy);
    fbPixel("Purchase", { value: 370 }, `Purchase-${ORDER}`);
    // بلا await: الحدث لازم يكون طلع بالفعل، وإلا ضاع مع router.push.
    expect(fbq).toHaveBeenCalledTimes(1);
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("ما بتبعتش أي بيانات عميل خام للمتصفح", () => {
    const fbq = vi.fn();
    vi.stubGlobal("window", { fbq });
    fbPixel("Purchase", { value: 370, email: "Buyer@Example.com", phone: "01055351494" }, "Purchase-x");
    const params = fbq.mock.calls[0][2];
    expect(params.email).toBeUndefined();
    expect(params.phone).toBeUndefined();
    expect(params.value).toBe(370);
  });

  it("لو البكسل محجوب: ما بترميش ولا بتوقف أي شيء", () => {
    vi.stubGlobal("window", {});
    expect(() => fbPixel("Purchase", { value: 1 }, "Purchase-x")).not.toThrow();
    vi.stubGlobal("window", { fbq: () => { throw new Error("blocked"); } });
    expect(() => fbPixel("Purchase", { value: 1 }, "Purchase-x")).not.toThrow();
  });
});

// ── المسارات: مفيش fbTrack("Purchase") تاني ────────────────────────────────
describe("مصدر Purchase في صفحات الشيك آوت", () => {
  it("صفحة الشيك آوت: بكسل بس، بلا fbTrack", () => {
    const page = src("app/checkout/page.js");
    expect(page).not.toContain('fbTrack("Purchase"');
    expect(page).toContain('fbPixel("Purchase"');
    expect(page).toContain("}, `Purchase-${orderId}`);");
  });

  it("صفحة الشكر: بكسل بس، بلا fbTrack", () => {
    const page = src("app/thank-you/page.js");
    expect(page).not.toContain('fbTrack("Purchase"');
    expect(page).toContain('fbPixel("Purchase"');
    expect(page).toContain("}, `Purchase-${parsed.orderId}`);");
  });

  it("بقية الأحداث لسه بتعدّي على fbTrack (متصفح + سيرفر)", () => {
    // الحدث التاني في الشيك آوت ما اتلمسش.
    expect(src("app/checkout/page.js")).toContain('fbTrack("InitiateCheckout"');
    // وfbTrack نفسها لسه فيها النصفتين.
    const lib = src("lib/fbTrack.js");
    expect(lib).toContain('window.fbq("track", eventName');
    expect(lib).toContain('navigator.sendBeacon(endpoint, blob)');
    expect(lib).toContain('"/api/fb-track"');
  });

  it("حدث غير Purchase على /api/fb-track ما اتغيرش: بيوصل ميتا بنفس event_id", async () => {
    process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await fbTrackPOST(new Request("https://windeg.com/api/fb-track", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://windeg.com" },
      body: JSON.stringify({ event_name: "AddToCart", event_id: "AddToCart-abc", value: 250, currency: "EGP", content_ids: ["p1"] }),
    }));
    expect(response.status).toBe(200);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data[0];
    expect(sent.event_name).toBe("AddToCart");
    expect(sent.event_id).toBe("AddToCart-abc");
    expect(sent.action_source).toBe("website");
  });
});

// ── بيانات المطابقة تُحفظ وقت إنشاء المحاولة ───────────────────────────────
describe("حفظ IP و UA على المحاولة وقت الإنشاء", () => {
  const quote = {
    subtotal: 1000, discount: 0, shipping: 0, total: 1000,
    cartItems: [{ id: "A", qty: 1 }], lineItems: [{ productId: "A", price: 1000, quantity: 1 }],
    discountLines: [], customerIdentity: { email: "new@example.com", phone: "01012345678", governorate: "Cairo" },
  };
  const input = {
    orderId: "WIND-matching-123", paymentMethod: "cod", quoteToken: "signed",
    formData: { email: "new@example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo", postalCode: "11511" },
  };
  let docs, versions, store, serial;

  beforeEach(() => {
    docs = new Map(); versions = new Map(); serial = 0;
    store = {
      get: vi.fn(async (c, id) => (docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) } : null)),
      query: vi.fn(async () => []),
      commit: vi.fn(async (writes) => {
        if (writes.some((w) => (w.create && docs.has(`${w.collection}/${w.id}`)))) {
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

  const run = (meta) => persistVerifiedCheckout(
    { ...input, meta },
    { store, verify: async () => structuredClone(quote), now: () => new Date("2026-12-31T22:28:18.434Z") },
  );

  it("IP و UA بيتحفظوا مع المحاولة زي fbp/fbc", async () => {
    await run({ fbp: "fb.1.1700000000000.111", fbc: "fb.1.1700000000000.222", ip: "197.51.10.7", ua: "Mozilla/5.0 (iPhone)" });
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).meta).toEqual({
      fbp: "fb.1.1700000000000.111", fbc: "fb.1.1700000000000.222", ip: "197.51.10.7", ua: "Mozilla/5.0 (iPhone)",
    });
  });

  it("بيانات المطابقة ما بتتكتبش على مستند الطلب", async () => {
    await run({ fbp: "fb.1.1700000000000.111", ip: "197.51.10.7", ua: "Mozilla/5.0 (iPhone)" });
    const order = JSON.stringify(docs.get(`Orders/${input.orderId}`));
    expect(order).not.toContain("197.51.10.7");
    expect(order).not.toContain("Mozilla/5.0");
    expect(order).not.toContain("fb.1.1700000000000.111");
  });

  it("قيمة IP مش صالحة أو UA فيه حروف تحكم بتتشال قبل التخزين", async () => {
    await run({ ip: "not-an-ip", ua: "Mozilla\u0000/5.0\u001f" });
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).meta).toEqual({ ua: "Mozilla/5.0" });
  });

  it("IP غير صالح وحده ما بيتخزنش، والطلب يمشي عادي", async () => {
    const id = "WIND-matching-456";
    await persistVerifiedCheckout(
      { ...input, orderId: id, meta: { ip: "999.1.1.1" } },
      { store, verify: async () => structuredClone(quote), now: () => new Date("2026-12-31T22:28:18.434Z") },
    );
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${id}`).meta).toBeUndefined();
    expect(docs.has(`Orders/${id}`)).toBe(true);
  });

  it("sanitizeMetaCookies: IPv6 مقبول، IPv4 غير صالح مرفوض، UA محدود الطول", () => {
    expect(sanitizeMetaCookies({ ip: "2a01:4f8:1c1c:1::1" })).toEqual({ ip: "2a01:4f8:1c1c:1::1" });
    expect(sanitizeMetaCookies({ ip: "197.51.10.7" })).toEqual({ ip: "197.51.10.7" });
    expect(sanitizeMetaCookies({ ip: "999.1.1.1" })).toBeNull();
    expect(sanitizeMetaCookies({ ip: "windeg.com" })).toBeNull();
    expect(sanitizeMetaCookies({ ip: "1.2.3.4; DROP" })).toBeNull();
    expect(sanitizeMetaCookies({ ua: "x".repeat(900) }).ua).toHaveLength(400);
    expect(sanitizeMetaCookies({ ua: "   " })).toBeNull();
  });
});

// ── الحمولة السيرفرية ──────────────────────────────────────────────────────
describe("الحمولة السيرفرية بعد إضافة بيانات المطابقة", () => {
  it("IP و UA المحفوظين بيوصلوا user_data", async () => {
    const { data } = await buildSiteOrderPurchasePayload(attempt());
    expect(data[0].user_data.client_ip_address).toBe("197.51.10.7");
    expect(data[0].user_data.client_user_agent).toContain("Mozilla/5.0");
  });

  it("غياب IP أو UA ما بيمنعش الإرسال", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "t1" }), { status: 200 }));
    const result = await sendSiteOrderPurchase(attempt({ meta: { fbp: "fb.1.1700000000000.111" } }), { fetchImpl: fetchMock, token: "token" });
    expect(result.sent).toBe(true);
    const user = JSON.parse(fetchMock.mock.calls[0][1].body).data[0].user_data;
    expect(user.client_ip_address).toBeUndefined();
    expect(user.client_user_agent).toBeUndefined();
    expect(user.fbp).toBe("fb.1.1700000000000.111");
  });

  // external_id بنفس شكل /api/fb-track بالحرف: الحساب أولًا، والمتصفح بعده،
  // وقيمة واحدة تبقى نصًا مش مصفوفة (route.js:214-216).
  it("external_id: الحساب ثم المتصفح في مصفوفة لما الاتنين موجودين", async () => {
    const visitorHash = "a".repeat(64);
    const accountHash = "b".repeat(64);
    const { data } = await buildSiteOrderPurchasePayload(attempt({ meta: { ...attempt().meta, visitorHash, accountHash } }));
    expect(data[0].user_data.external_id).toEqual([accountHash, visitorHash]);
  });

  it("external_id: الحساب وحده يبقى نصًا", async () => {
    const accountHash = "b".repeat(64);
    const { data } = await buildSiteOrderPurchasePayload(attempt({ meta: { ...attempt().meta, accountHash } }));
    expect(data[0].user_data.external_id).toBe(accountHash);
  });

  it("external_id: المتصفح وحده يبقى نصًا", async () => {
    const visitorHash = "a".repeat(64);
    const { data } = await buildSiteOrderPurchasePayload(attempt({ meta: { ...attempt().meta, visitorHash } }));
    expect(data[0].user_data.external_id).toBe(visitorHash);
  });

  it("قيمة خام في meta لا تتحول لـexternal_id", async () => {
    const { data } = await buildSiteOrderPurchasePayload(attempt({
      meta: { ...attempt().meta, external_id: "wind-browser-generated-id" },
    }));
    expect(data[0].user_data.external_id).toBeUndefined();
  });
});

// ── الـoutbox: هوية ثابتة، فشل ميتا ما بيأثرش على الطلب ────────────────────
describe("مهمة meta_purchase بعد التغيير", () => {
  let docs, versions, serial, store, fetchMock, clock;

  const seed = (key, data) => { docs.set(key, structuredClone(data)); versions.set(key, String(++serial)); };

  beforeEach(() => {
    docs = new Map(); versions = new Map(); serial = 0; clock = Date.parse("2026-12-31T22:28:18.434Z");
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
    seed(`Orders/${ORDER}`, { Name: ORDER, "Order Number": 1895, "Financial Status": "pending", "Payment Method": "cod", Total: 370 });
    seed(JOB, {
      schemaVersion: 1, orderId: ORDER, type: "meta_purchase", state: "pending", attempts: 0,
      createdAt: new Date(clock).toISOString(), nextAttemptAt: new Date(clock).toISOString(),
    });
    process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "trace-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  const run = () => processCheckoutJob(JOB_ID, { store, handlers: checkoutDeliveryHandlers({ store }), now: () => new Date(clock) });
  const sentBody = (index = 0) => JSON.parse(fetchMock.mock.calls[index][1].body).data[0];

  it("إعادة المحاولة ما بتنشئش هوية حدث جديدة", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    expect((await run()).state).toBe("retry");
    clock += 31000;
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "t2" }), { status: 200 }));
    expect((await run()).state).toBe("done");
    const ids = fetchMock.mock.calls.map((_, index) => sentBody(index).event_id);
    expect(new Set(ids)).toEqual(new Set([`Purchase-${ORDER}`]));
    const ips = fetchMock.mock.calls.map((_, index) => sentBody(index).user_data.client_ip_address);
    expect(new Set(ips)).toEqual(new Set(["197.51.10.7"]));
  });

  it("فشل ميتا ما بيلمسش الطلب ولا المحاولة ولا بقية المهام", async () => {
    const orderBefore = JSON.stringify(docs.get(`Orders/${ORDER}`));
    const attemptBefore = JSON.stringify(docs.get(`WindCheckoutAttempts/${ORDER}`));
    const jobBefore = { ...docs.get(JOB) };
    fetchMock.mockImplementation(async () => { throw new Error("network down"); });
    expect((await run()).state).toBe("retry");
    expect(JSON.stringify(docs.get(`Orders/${ORDER}`))).toBe(orderBefore);
    expect(JSON.stringify(docs.get(`WindCheckoutAttempts/${ORDER}`))).toBe(attemptBefore);
    expect(docs.get(JOB)).toMatchObject({ type: "meta_purchase", state: "retry", attempts: jobBefore.attempts + 1 });
  });

  it("غياب IP/UA على المحاولة القديمة ما بيمنعش الإرسال", async () => {
    const record = docs.get(`WindCheckoutAttempts/${ORDER}`);
    delete record.meta.ip;
    delete record.meta.ua;
    expect((await run()).state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody().user_data.client_ip_address).toBeUndefined();
  });
});
