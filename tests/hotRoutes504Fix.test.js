import { beforeEach, describe, expect, it, vi } from "vitest";

// The Firebase SDK is loaded behind dynamic import()s in these routes —
// vi.mock intercepts those too, so a KV HIT provably never evaluates the SDK.
vi.mock("@/lib/kv-cache", () => ({ kvGet: vi.fn(), kvSet: vi.fn(async () => true) }));
vi.mock("@/lib/firebase", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("firebase/firestore/lite", () => ({
  collection: vi.fn((...a) => ({ __collection: a })),
  doc: vi.fn((...a) => ({ __doc: a })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn((...a) => ({ __query: a })),
  where: vi.fn((...a) => ({ __where: a })),
  documentId: vi.fn(() => "__docId__"),
}));
// The routes only use NextResponse.json; keep the real Response semantics.
vi.mock("next/server", () => ({
  NextResponse: { json: (body, init) => Response.json(body, init) },
}));

import { GET as getProductStats } from "@/app/api/product-stats/route";
import { GET as getOffers } from "@/app/api/offers/route";
import { GET as getHomepage } from "@/app/api/homepage/route";
import { kvGet, kvSet } from "@/lib/kv-cache";
import { doc, getDoc, getDocs } from "firebase/firestore/lite";

const CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=600";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("GET /api/product-stats (504 fix: edge cache + lazy Firebase)", () => {
  const call = (handle = "hoodie-dress") =>
    getProductStats(new Request(`https://windeg.com/api/product-stats?handle=${handle}`));

  it("KV HIT returns cached stats without touching Firestore and is edge-cacheable", async () => {
    kvGet.mockResolvedValueOnce({ count: 3, rating: 4.5, handle: "hoodie-dress" });
    const res = await call();
    expect(res.headers.get("X-Cache")).toBe("HIT");
    expect(res.headers.get("Cache-Control")).toBe(CACHE_CONTROL);
    expect(getDoc).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ count: 3, rating: 4.5, handle: "hoodie-dress" });
  });

  it("KV MISS reads Firestore once, stores the result, and is edge-cacheable", async () => {
    kvGet.mockResolvedValueOnce(null);
    getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ totalCount: 4, totalRatingSum: 18 }) });
    const res = await call();
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(res.headers.get("Cache-Control")).toBe(CACHE_CONTROL);
    expect(await res.json()).toEqual({ count: 4, rating: 4.5, handle: "hoodie-dress" });
    expect(kvSet).toHaveBeenCalledWith("product_stats_hoodie-dress", { count: 4, rating: 4.5, handle: "hoodie-dress" });
  });

  it("unknown handle returns the zero default and is still edge-cacheable", async () => {
    kvGet.mockResolvedValueOnce(null);
    getDoc.mockResolvedValueOnce({ exists: () => false });
    const res = await call();
    expect(res.headers.get("Cache-Control")).toBe(CACHE_CONTROL);
    expect(await res.json()).toEqual({ count: 0, rating: 5, handle: "hoodie-dress" });
    expect(kvSet).not.toHaveBeenCalled();
  });

  it("missing handle is a 400", async () => {
    const res = await getProductStats(new Request("https://windeg.com/api/product-stats"));
    expect(res.status).toBe(400);
  });
});

describe("GET /api/offers (504 fix: KV cache per environment)", () => {
  const offerDocs = [
    { id: "auto1", data: () => ({ type: "buy1_40off2nd", active: true, environment: "production", displayText: "40% off 2nd" }) },
    { id: "coupon1", data: () => ({ type: "coupon_fixed", active: true, environment: "production", couponCode: "SECRET", config: { x: 1 }, displayText: "Coupon" }) },
    { id: "inactive1", data: () => ({ type: "buy1_40off2nd", active: false, environment: "production" }) },
    { id: "preview1", data: () => ({ type: "buy1_40off2nd", active: true, environment: "preview", displayText: "Preview only" }) },
  ];
  const shippingRules = { freeAbove: 2000 };

  beforeEach(() => {
    getDocs.mockResolvedValue({ docs: offerDocs });
    getDoc.mockResolvedValue({ exists: () => true, data: () => shippingRules });
  });

  it("production KV HIT serves the cached payload without touching Firestore", async () => {
    const cached = { success: true, offers: [{ id: "auto1" }], shippingRules };
    kvGet.mockResolvedValueOnce(cached);
    const res = await getOffers(new Request("https://windeg.com/api/offers"));
    expect(res.headers.get("X-Cache")).toBe("HIT");
    expect(res.headers.get("Cache-Control")).toBe(CACHE_CONTROL);
    expect(getDocs).not.toHaveBeenCalled();
    expect(getDoc).not.toHaveBeenCalled();
    expect(await res.json()).toEqual(cached);
  });

  it("production KV MISS scans once, strips coupon secrets, and caches under the production key", async () => {
    kvGet.mockResolvedValueOnce(null);
    const res = await getOffers(new Request("https://windeg.com/api/offers"));
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(res.headers.get("Cache-Control")).toBe(CACHE_CONTROL);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.shippingRules).toEqual(shippingRules);
    expect(body.offers.map((o) => o.id).sort()).toEqual(["auto1", "coupon1"]);
    const coupon = body.offers.find((o) => o.id === "coupon1");
    expect(coupon.couponCode).toBeUndefined();
    expect(coupon.config).toBeUndefined();
    expect(kvSet).toHaveBeenCalledTimes(1);
    expect(kvSet.mock.calls[0][0]).toBe("offers_active_v1_production");
    expect(kvSet.mock.calls[0][1]).toEqual(body);
    // The production request must read the production shipping-rules doc.
    expect(doc.mock.calls.some((c) => c[2] === "offerShippingRules_production")).toBe(true);
  });

  it("preview host caches under the preview key and only serves preview offers", async () => {
    kvGet.mockResolvedValueOnce(null);
    const res = await getOffers(new Request("https://abc123.windeg.pages.dev/api/offers"));
    const body = await res.json();
    expect(body.offers.map((o) => o.id)).toEqual(["preview1"]);
    expect(kvSet.mock.calls[0][0]).toBe("offers_active_v1_preview");
    expect(doc.mock.calls.some((c) => c[2] === "offerShippingRules_preview")).toBe(true);
  });
});

describe("GET /api/homepage (504 fix: lazy Firebase)", () => {
  it("KV HIT returns cached data without touching Firestore", async () => {
    const cached = { layout: { sections: [] }, hero: { slides: [] } };
    kvGet.mockResolvedValueOnce(cached);
    const res = await getHomepage();
    expect((await res.json()).source).toBe("cache");
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
  });

  it("KV MISS with empty sections reads layout+hero once and caches", async () => {
    kvGet.mockResolvedValueOnce(null);
    getDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ sections: [] }) })
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ slides: [] }) });
    const body = await (await getHomepage()).json();
    expect(body.source).toBe("firebase");
    expect(body.data).toEqual({ layout: { sections: [] }, hero: { slides: [] } });
    expect(getDoc).toHaveBeenCalledTimes(2);
    expect(getDocs).not.toHaveBeenCalled();
    expect(kvSet).toHaveBeenCalledWith("homepage_data_v1", { layout: { sections: [] }, hero: { slides: [] } });
  });
});

describe("getSiteSettingsServer (504 fix: 500ms KV timeout)", () => {
  // React cache() memoizes per module instance — reload it per test.
  const load = async () => {
    vi.resetModules();
    return (await import("@/lib/getSiteSettingsServer")).getSiteSettingsServer;
  };

  it("KV HIT returns cached settings without touching Firestore", async () => {
    kvGet.mockResolvedValueOnce({ siteName: "WIND" });
    const fn = await load();
    expect(await fn()).toEqual({ siteName: "WIND" });
    expect(getDoc).not.toHaveBeenCalled();
  });

  it("KV MISS falls through to Firestore once and caches", async () => {
    kvGet.mockResolvedValueOnce(null);
    getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ siteName: "WIND" }) });
    const fn = await load();
    expect(await fn()).toEqual({ siteName: "WIND" });
    expect(kvSet).toHaveBeenCalledWith("site_settings_v1", { siteName: "WIND" });
  });

  it("a KV read slower than 500ms returns null without touching Firestore", async () => {
    kvGet.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r({ siteName: "WIND" }), 650)));
    const fn = await load();
    const start = Date.now();
    expect(await fn()).toBeNull();
    expect(Date.now() - start).toBeLessThan(1500);
    expect(getDoc).not.toHaveBeenCalled();
    expect(kvSet).not.toHaveBeenCalled();
  });
});
