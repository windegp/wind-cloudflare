// /api/fb-track ما بيقبلش Purchase. له مُرسل سيرفري واحد: مهمة الـoutbox.
// الاختبارات هنا بتثبت أربع حاجات: الطلب بيترجع 400، ما فيش أي اتصال بميتا،
// بقية الأحداث شغالة، والـoutbox لسه بيبعت Purchase طبيعي.
import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { POST } from "@/app/api/fb-track/route";
import { processCheckoutJob } from "@/lib/checkoutOutbox";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { buildSiteOrderPurchasePayload } from "@/lib/metaPurchaseEvent";

const ORDER = "WIND-D-12121212-3434-4565-8787-909090909090";
const JOB_ID = `${ORDER}.meta_purchase`;

const call = (body) => POST(new Request("https://windeg.com/api/fb-track", {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: "https://windeg.com" },
  body: JSON.stringify(body),
}));

let fetchMock;
beforeEach(() => {
  process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "t1" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

describe("/api/fb-track: Purchase ممنوع", () => {
  it("طلب Purchase بيرجع 400 وبلا أي اتصال بـGraph API", async () => {
    const response = await call({
      event_name: "Purchase", event_id: `Purchase-${ORDER}`, value: 595, currency: "EGP",
      order_id: ORDER, email: "windegp@gmail.com", phone: "01055351494",
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("غير مسموح");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("بيرجع 400 قبل أي قراءة حساب أو معالجة، فما فيش أثر جانبي", async () => {
    const response = await call({ event_name: "Purchase", event_id: "x" });
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("بقية الأحداث المستخدمة في المتجر شغالة زي ما هي", async () => {
    for (const event_name of ["PageView", "ViewContent", "AddToCart", "InitiateCheckout", "Lead"]) {
      fetchMock.mockClear();
      const response = await call({ event_name, event_id: `${event_name}-1`, value: 100, currency: "EGP", content_ids: ["p1"] });
      expect(response.status, event_name).toBe(200);
      expect(fetchMock, event_name).toHaveBeenCalledTimes(1);
      const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data[0];
      expect(sent.event_name).toBe(event_name);
      expect(sent.event_id).toBe(`${event_name}-1`);
    }
  });
});

describe("مهمة الـoutbox لسه بتبعت Purchase", () => {
  it("المهمة بتوصل done وبتبعت Purchase واحد لميتا", async () => {
    const docs = new Map();
    const versions = new Map();
    let serial = 0;
    const seed = (key, data) => { docs.set(key, structuredClone(data)); versions.set(key, String(++serial)); };
    const store = {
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
    seed(`WindCheckoutAttempts/${ORDER}`, {
      schemaVersion: 1, orderId: ORDER, paymentMethod: "cod", status: "confirmed",
      createdAt: "2027-01-01T08:41:42.941Z",
      customer: { email: "windegp@gmail.com", phone: "01055351494", firstName: "تجربة", lastName: "Muse", address: "شارع", city: "القاهرة", governorate: "القاهرة", postalCode: "" },
      financials: { subtotal: 525, discount: 0, shipping: 70, total: 595, currency: "EGP", lineItems: [{ productId: "P1", productHandle: "pullover", price: 525, quantity: 1 }] },
      meta: { fbp: "fb.1.1700000000000.111", ip: "1.2.3.4", ua: "UA/1.0", visitorHash: "a".repeat(64) },
    });
    seed(`WindCheckoutOutbox/${JOB_ID}`, {
      schemaVersion: 1, orderId: ORDER, type: "meta_purchase", state: "pending", attempts: 0,
      createdAt: "2027-01-01T08:41:42.941Z", nextAttemptAt: "2027-01-01T08:41:42.941Z",
    });

    const result = await processCheckoutJob(JOB_ID, {
      store, handlers: checkoutDeliveryHandlers({ store }), now: () => new Date("2027-01-01T08:41:55.000Z"),
    });
    expect(result.state).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data[0];
    expect(sent.event_name).toBe("Purchase");
    expect(sent.event_id).toBe(`Purchase-${ORDER}`);
    expect(sent.custom_data.value).toBe(595);
    expect(docs.get(`WindCheckoutOutbox/${JOB_ID}`)).toMatchObject({ state: "done", providerId: "t1" });

    // ونفس الحمولة تُبنى مباشرة من المستند بنفس المعرّف.
    const built = await buildSiteOrderPurchasePayload(docs.get(`WindCheckoutAttempts/${ORDER}`));
    expect(built.data[0].event_id).toBe(sent.event_id);
  });
});
