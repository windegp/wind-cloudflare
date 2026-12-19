import { describe, expect, it, vi } from "vitest";
import {
  MAX_EMAIL_RECOMMENDATIONS,
  normalizeRecommendationHandles,
  productEmailRecommendationHandles,
  productsForHandles,
  resolveEmailRecommendations,
} from "@/lib/orderEmailRecommendations";

const P = (handle, extra = {}) => ({
  id: handle, handle, title: handle, seo: { handle }, variants: [{ inventoryStatus: "IN_STOCK" }], ...extra,
});
const unavailable = (handle) => P(handle, { variants: [{ inventoryStatus: "OUT_OF_STOCK" }] });

describe("normalizeRecommendationHandles", () => {
  it("trims, lowercases, dedupes and caps at six", () => {
    expect(normalizeRecommendationHandles(" A , b, a ,, C ")).toEqual(["a", "b", "c"]);
    expect(normalizeRecommendationHandles(["x", "X", "y"])).toEqual(["x", "y"]);
    expect(normalizeRecommendationHandles("a,b,c,d,e,f,g,h")).toHaveLength(MAX_EMAIL_RECOMMENDATIONS);
    expect(normalizeRecommendationHandles(null)).toEqual([]);
  });
});

describe("resolveEmailRecommendations", () => {
  it("takes the product's own list first, then the global slot, then automatic", () => {
    const picked = resolveEmailRecommendations({
      sources: [[P("own-1")], [P("global-1"), P("global-2")], [P("auto-1"), P("auto-2")]],
      limit: 6,
    });
    expect(picked.map((p) => p.handle)).toEqual(["own-1", "global-1", "global-2", "auto-1", "auto-2"]);
  });

  it("never shows the ordered product itself", () => {
    const picked = resolveEmailRecommendations({
      sources: [[P("ordered"), P("own-2")], [P("global-1")]],
      orderedKeys: ["ordered", "prod-id"],
    });
    expect(picked.map((p) => p.handle)).toEqual(["own-2", "global-1"]);
  });

  it("skips an unavailable pick and fills from the next source", () => {
    const picked = resolveEmailRecommendations({
      sources: [[unavailable("sold-out"), P("own-2")], [P("global-1")], [P("auto-1")]],
      isAvailable: (p) => p.variants[0].inventoryStatus === "IN_STOCK",
      limit: 3,
    });
    expect(picked.map((p) => p.handle)).toEqual(["own-2", "global-1", "auto-1"]);
  });

  it("tops up to six by default when the picks are fewer", () => {
    const picked = resolveEmailRecommendations({
      sources: [[P("own-1"), P("own-2")], [], [P("a1"), P("a2"), P("a3"), P("a4"), P("a5")]],
    });
    expect(picked).toHaveLength(6);
    expect(picked.map((p) => p.handle)).toEqual(["own-1", "own-2", "a1", "a2", "a3", "a4"]);
  });

  it("stops at the picks when topUp is off", () => {
    const picked = resolveEmailRecommendations({
      sources: [[P("own-1")], [P("global-1")], [P("a1"), P("a2")]],
      topUp: false,
    });
    expect(picked.map((p) => p.handle)).toEqual(["own-1"]);
  });

  it("dedupes across sources and caps at the limit", () => {
    const picked = resolveEmailRecommendations({
      sources: [[P("same")], [P("same"), P("b")], [P("c"), P("d"), P("e")]],
      limit: 4,
    });
    expect(picked.map((p) => p.handle)).toEqual(["same", "b", "c", "d"]);
  });
});

describe("product picks on a product document", () => {
  it("reads handles from metafields and caps them", () => {
    expect(productEmailRecommendationHandles({ metafields: { emailRecommendationHandles: "a, b, a" } }))
      .toEqual(["a", "b"]);
    expect(productEmailRecommendationHandles({ emailRecommendationHandles: "a,b,c,d,e,f,g" })).toHaveLength(6);
    expect(productEmailRecommendationHandles({})).toEqual([]);
  });

  it("maps handles to catalog products in the chosen order", () => {
    const catalog = [P("a"), P("b"), P("c")];
    expect(productsForHandles(["c", "missing", "a"], catalog).map((p) => p.handle)).toEqual(["c", "a"]);
  });
});

// ── التكامل: getOrderEmailExtras بيستخدم الترتيب ده فعلًا ────────────────────
import { getOrderEmailExtras } from "@/lib/orderEmailExtras";

function makeStore({ products = [], settings = {} } = {}) {
  return {
    getData: vi.fn(async (collection, id) => {
      if (collection === "settings") return { promotions: settings };
      if (collection === "homepage") return null;
      return products.find((p) => p.id === id) || null;
    }),
    query: vi.fn(async (collection) => {
      if (collection !== "products") return [];
      return products.map((p) => ({ id: p.id, data: p }));
    }),
    commit: vi.fn(async () => {}),
    get: vi.fn(async () => null),
  };
}

describe("getOrderEmailExtras recommendations", () => {
  it("uses the ordered product's own list before the global slot", async () => {
    const store = makeStore({
      products: [
        { id: "p1", handle: "p1", title: "p1", seo: { handle: "p1" }, variants: [{ inventoryStatus: "IN_STOCK" }], metafields: { emailRecommendationHandles: "own-1, own-2" } },
        { id: "own-1", handle: "own-1", title: "own-1", seo: { handle: "own-1" }, variants: [{ inventoryStatus: "IN_STOCK" }] },
        { id: "own-2", handle: "own-2", title: "own-2", seo: { handle: "own-2" }, variants: [{ inventoryStatus: "IN_STOCK" }] },
        { id: "g1", handle: "g1", title: "g1", seo: { handle: "g1" }, variants: [{ inventoryStatus: "IN_STOCK" }] },
      ],
      settings: { orderEmailRecommendations: { productIds: ["g1"], topUp: false } },
    });
    const extras = await getOrderEmailExtras({
      orderId: "WIND-1-AA", items: [{ productId: "p1" }], store,
    });
    expect(extras.recommendations.map((p) => p.handle)).toEqual(["own-1", "own-2"]);
  });

  it("keeps every valid manual pick across a multi-item order, in line order", async () => {
    const inStock = [{ inventoryStatus: "IN_STOCK" }];
    const store = makeStore({
      products: [
        // المنتج الأول في الطلب: اختيار غير متاح + منتج موجود في الطلب نفسه قبل اختيارين صالحين.
        { id: "p1", handle: "p1", title: "p1", seo: { handle: "p1" }, variants: inStock,
          metafields: { emailRecommendationHandles: "gone, p2, own-a, own-b" } },
        // المنتج التاني: خمسة اختيارات صالحة.
        { id: "p2", handle: "p2", title: "p2", seo: { handle: "p2" }, variants: inStock,
          metafields: { emailRecommendationHandles: "own-c, own-d, own-e, own-f, own-g" } },
        { id: "gone", handle: "gone", title: "gone", seo: { handle: "gone" }, variants: [{ inventoryStatus: "OUT_OF_STOCK" }] },
        ...["own-a", "own-b", "own-c", "own-d", "own-e", "own-f", "own-g"].map((handle) => (
          { id: handle, handle, title: handle, seo: { handle }, variants: inStock }
        )),
        // منتجات تلقائية كانت هتكمّل لو الاختيار اليدوي اتقصّ.
        ...["auto-1", "auto-2", "auto-3"].map((handle) => (
          { id: handle, handle, title: handle, seo: { handle }, variants: inStock }
        )),
      ],
      settings: { orderEmailRecommendations: { productIds: [], topUp: true } },
    });

    const extras = await getOrderEmailExtras({
      orderId: "WIND-3-AA", items: [{ productId: "p1" }, { productId: "p2" }], store,
    });
    const handles = extras.recommendations.map((p) => p.handle);

    // الاختيارات الصالحة الستة بالظبط، بترتيب سطور الطلب — ولا اختيار تلقائي.
    expect(handles).toEqual(["own-a", "own-b", "own-c", "own-d", "own-e", "own-f"]);
    expect(handles).not.toContain("gone");
    expect(handles).not.toContain("p2");
    expect(handles).not.toContain("own-g");
    expect(handles.some((h) => h.startsWith("auto-"))).toBe(false);
  });

  it("falls back to the global slot, skipping unavailable picks and topping up", async () => {
    const store = makeStore({
      products: [
        { id: "p1", handle: "p1", title: "p1", seo: { handle: "p1" }, variants: [{ inventoryStatus: "IN_STOCK" }] },
        { id: "gone", handle: "gone", title: "gone", seo: { handle: "gone" }, variants: [{ inventoryStatus: "OUT_OF_STOCK" }] },
        { id: "g1", handle: "g1", title: "g1", seo: { handle: "g1" }, variants: [{ inventoryStatus: "IN_STOCK" }] },
        { id: "a1", handle: "a1", title: "a1", seo: { handle: "a1" }, variants: [{ inventoryStatus: "IN_STOCK" }] },
      ],
      settings: { orderEmailRecommendations: { productIds: ["gone", "g1"], topUp: true } },
    });
    const extras = await getOrderEmailExtras({
      orderId: "WIND-2-AA", items: [{ productId: "p1" }], store,
    });
    const handles = extras.recommendations.map((p) => p.handle);
    expect(handles[0]).toBe("g1");
    expect(handles).not.toContain("gone");
    expect(handles).not.toContain("p1");
    expect(handles).toContain("a1");
  });
});
