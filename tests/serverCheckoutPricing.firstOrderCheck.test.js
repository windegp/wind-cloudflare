import { beforeEach, describe, expect, it, vi } from "vitest";

// فحص «أول طلب» لازم يتقري من الإعدادات في كل طلب:
// يتخطى وهو مقفول، ويرجع يشتغل أول ما أي إعداد منهم يتفعّل.
const harness = vi.hoisted(() => {
  const state = { docs: new Map(), offers: [], subscribers: new Map(), calls: { getData: 0, query: 0 } };

  const api = {
    getDb: vi.fn(() => ({ testDatabase: true })),
    doc: vi.fn((_db, collectionName, id) => ({ kind: "document", collection: collectionName, id: String(id) })),
    collection: vi.fn((_db, collectionName) => ({ kind: "collection", collection: collectionName })),
    where: vi.fn((field, operator, value) => ({ field, operator, value })),
    limit: vi.fn((value) => ({ kind: "limit", value })),
    query: vi.fn((target, ...constraints) => ({ ...target, kind: "query", constraints })),
    getDoc: vi.fn(async (reference) => {
      const value = state.docs.get(`${reference.collection}/${reference.id}`);
      return { id: reference.id, exists: () => value !== undefined, data: () => value };
    }),
    getDocs: vi.fn(async (reference) => {
      if (reference.collection === "offers" && reference.kind === "collection") {
        const docs = state.offers.map(({ id, ...data }) => ({ id, data: () => data }));
        return { docs, empty: docs.length === 0 };
      }
      return { docs: [], empty: true };
    }),
    getData: vi.fn(async (collectionName, id) => {
      state.calls.getData += 1;
      return state.docs.get(`${collectionName}/${id}`) ?? null;
    }),
    queryCustomers: vi.fn(async (collectionName, { filters = [] } = {}) => {
      state.calls.query += 1;
      return [...state.docs.entries()]
        .filter(([key]) => key.startsWith(`${collectionName}/`))
        .map(([key, data]) => ({ id: key.slice(collectionName.length + 1), data, version: "v1" }))
        .filter((row) => filters.every((filter) => (filter.op === "EQUAL" ? row.data[filter.field] === filter.value : false)));
    }),
    state,
  };

  return api;
});

vi.mock("@/lib/firebase", () => ({ getDb: harness.getDb }));
vi.mock("firebase/firestore/lite", () => ({
  collection: harness.collection,
  doc: harness.doc,
  getDoc: harness.getDoc,
  getDocs: harness.getDocs,
  limit: harness.limit,
  query: harness.query,
  where: harness.where,
}));
vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: { getData: harness.getData, query: harness.queryCustomers },
}));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: async (collectionName, id) => harness.state.subscribers.get(`${collectionName}/${id}`) ?? null,
}));
vi.mock("@/lib/cartRecoveryStore", () => ({ getCartRecovery: async () => null }));

import { createServerCheckoutQuote } from "@/lib/serverCheckoutPricing";

const basePromotions = {
  shippingCost: 70,
  shippingCostByGovernorate: { "القاهرة": 70 },
  freeShippingThreshold: 3000,
  firstOrderEnabled: false,
  firstOrderDiscount: 20,
  nextOrderEmail: { enabled: true, percent: 10 },
  subscriberDiscount: { enabled: false, firstOrderOnly: false, name: "خصم المشتركين", type: "percent", value: 15 },
  subscriberGame: { enabled: false, percent: 10, missPercent: 5, firstOrderOnly: false },
};

function install({ promotions = {}, customerDocs = {} } = {}) {
  const { state } = harness;
  state.docs.clear();
  state.subscribers.clear();
  state.offers = [];
  state.calls.getData = 0;
  state.calls.query = 0;
  state.docs.set("products/p-1", { handle: "p-1", title: "منتج", price: 500, status: "Active", variants: [] });
  state.docs.set("settings/siteSettings", { promotions: { ...basePromotions, ...promotions } });
  state.docs.set("settings/offerShippingRules_production", {});
  for (const [key, value] of Object.entries(customerDocs)) state.docs.set(key, value);
}

const input = {
  orderId: "ORDER-1",
  offersEnvironment: "production",
  governorate: "القاهرة",
  cartItems: [{ id: "p-1", qty: 1 }],
  customerEmail: "buyer@example.com",
  customerPhone: "01000000000",
};

const returningCustomer = {
  "Customers/buyer@example.com": { "Total Orders": 2 },
  "Customers/01000000000": { "Total Orders": 2 },
};

describe("checkout quote — فحص أول طلب شرطي", () => {
  beforeEach(() => {
    for (const key of Object.keys(harness)) {
      if (typeof harness[key]?.mockClear === "function") harness[key].mockClear();
    }
  });

  it("يشتغل مع nextOrderEmail مفعّل عشان كود الطلب القادم يتصدر لأول طلب", async () => {
    install();
    const quote = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBeGreaterThan(0);
    expect(quote.isFirstOrder).toBe(true);
    expect(quote.total).toBe(570);
  });

  it("يتخطى كل قراءات العملاء وكل الإعدادات مقفولة", async () => {
    install({ promotions: { nextOrderEmail: { enabled: false, percent: 10 } } });
    const quote = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBe(0);
    expect(harness.state.calls.query).toBe(0);
    expect(quote.isFirstOrder).toBe(false);
    expect(quote.total).toBe(570);
  });

  it("يشتغل لما خصم أول طلب يتفعّل", async () => {
    install({ promotions: { firstOrderEnabled: true } });
    const quote = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBeGreaterThan(0);
    expect(harness.state.calls.query).toBeGreaterThan(0);
    expect(quote.isFirstOrder).toBe(true);
    expect(quote.discount).toBe(100);
    expect(quote.discountSource).toBe("first_order");
  });

  it("يفضل متخطي لو الخصم مفعّل بقيمة غير صالحة (صفر)", async () => {
    install({ promotions: { firstOrderEnabled: true, firstOrderDiscount: 0, nextOrderEmail: { enabled: false, percent: 10 } } });
    const quote = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBe(0);
    expect(quote.isFirstOrder).toBe(false);
    expect(quote.discount).toBe(0);
  });

  it("يشتغل لما خصم المشتركين يتقيّد بأول طلب", async () => {
    install({ promotions: { subscriberDiscount: { enabled: true, firstOrderOnly: true, name: "خصم", type: "percent", value: 10 } } });
    await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBeGreaterThan(0);
  });

  it("يشتغل لما لعبة المشتركين تتقيّد بأول طلب", async () => {
    install({ promotions: { subscriberGame: { enabled: true, percent: 10, missPercent: 5, firstOrderOnly: true } } });
    await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBeGreaterThan(0);
  });

  it("يشتغل مع أي كود خصم", async () => {
    install({ customerDocs: { "promoCodes/SAVE10": { active: true, type: "percent", value: 10, scope: "all", usageType: "unlimited" } } });
    const quote = await createServerCheckoutQuote({ ...input, promoCode: "SAVE10" });
    expect(harness.state.calls.getData).toBeGreaterThan(0);
    expect(quote.isFirstOrder).toBe(true);
    expect(quote.discountSource).toBe("promo");
  });

  it("يرجع يشتغل في الطلب اللي بعده أول ما الإعداد يتفعّل (بيتقري في كل طلب)", async () => {
    install({ promotions: { nextOrderEmail: { enabled: false, percent: 10 } } });
    const first = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBe(0);
    expect(first.isFirstOrder).toBe(false);

    install({ promotions: { firstOrderEnabled: true } });
    const second = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBeGreaterThan(0);
    expect(second.isFirstOrder).toBe(true);
    expect(second.discountSource).toBe("first_order");

    install({ promotions: { nextOrderEmail: { enabled: false, percent: 10 } } });
    const third = await createServerCheckoutQuote(input);
    expect(harness.state.calls.getData).toBe(0);
    expect(third.isFirstOrder).toBe(false);
  });

  it("عميل عنده طلبات قبل كده مبياخدش خصم أول طلب", async () => {
    install({ promotions: { firstOrderEnabled: true }, customerDocs: returningCustomer });
    const quote = await createServerCheckoutQuote(input);
    expect(quote.isFirstOrder).toBe(false);
    expect(quote.discount).toBe(0);
  });
});
