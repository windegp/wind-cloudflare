import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";

// Harness: runs the real pricing engine against an in-memory Firestore so the
// whole quote JSON can be compared before/after any read-path change.
const harness = vi.hoisted(() => {
  const state = {
    docs: new Map(),
    offers: [],
    subscribers: new Map(),
  };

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
      if (reference.collection === "products" && reference.kind === "query") {
        const handleFilter = (reference.constraints || []).find((constraint) => constraint.field === "handle");
        const docs = [...state.docs.entries()]
          .filter(([key]) => key.startsWith("products/"))
          .map(([key, data]) => ({ id: key.slice("products/".length), data: () => data }))
          .filter((productDoc) => !handleFilter || productDoc.data().handle === handleFilter.value)
          .slice(0, 1);
        return { docs, empty: docs.length === 0 };
      }
      return { docs: [], empty: true };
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
  serverOrderStore: {
    getData: async (collectionName, id) => harness.state.docs.get(`${collectionName}/${id}`) ?? null,
    query: async (collectionName, { filters = [] } = {}) =>
      [...harness.state.docs.entries()]
        .filter(([key]) => key.startsWith(`${collectionName}/`))
        .map(([key, data]) => ({ id: key.slice(collectionName.length + 1), data, version: "v1" }))
        .filter((row) => filters.every((f) => {
          const value = row.data[f.field];
          if (f.op === "EQUAL") return value === f.value;
          return false;
        })),
  },
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: async (collectionName, id) => harness.state.subscribers.get(`${collectionName}/${id}`) ?? null,
}));

vi.mock("@/lib/cartRecoveryStore", () => ({
  getCartRecovery: async () => null,
}));

import { createServerCheckoutQuote } from "@/lib/serverCheckoutPricing";

const products = {
  "p-shawl": {
    handle: "shal-berry",
    title: "شال بيري",
    price: 595,
    compareAtPrice: 800,
    status: "Active",
    variants: [{ option1Value: "أسود" }, { option1Value: "بيج" }],
    images: ["https://media.windeg.com/products/00000000-0000-0000-0000-000000000001.webp"],
  },
  "p-cardigan": {
    handle: "cardigan",
    title: "كارديجان",
    price: 300,
    compareAtPrice: "",
    status: "Active",
    variants: [],
    images: ["https://media.windeg.com/products/00000000-0000-0000-0000-000000000002.webp"],
  },
  "p-coat": {
    handle: "coat",
    title: "بالطو",
    price: 1200,
    compareAtPrice: 1500,
    status: "Active",
    variants: [{ option1Value: "M" }, { option1Value: "L" }],
    images: ["https://media.windeg.com/products/00000000-0000-0000-0000-000000000003.webp"],
  },
  "p-hidden": {
    handle: "hidden-item",
    title: "منتج مخفي",
    price: 250,
    status: "Draft",
    variants: [],
    images: [],
  },
  "p-old": {
    handle: "old-shawl",
    title: "شال قديم",
    price: 100,
    status: "Redirected",
    redirectedTo: "p-shawl",
    variants: [],
    images: [],
  },
  "p-by-handle": {
    handle: "summer-dress",
    title: "فستان صيفي",
    price: 700,
    status: "Active",
    variants: [],
    images: [],
  },
};

const offers = [
  {
    id: "offer-nth",
    name: "خصم ٤٠٪ على القطعة الثانية",
    type: "nth_percent",
    active: true,
    environment: "production",
    config: { nth: 2, percent: 40 },
  },
  {
    id: "offer-coupon",
    name: "قسيمة شراء خصم ٥٠ ج.م",
    type: "coupon_fixed",
    active: true,
    environment: "production",
    couponCode: "WWF",
    minCart: 0,
    productScope: "all",
    config: { amount: 50 },
  },
];

const basePromotions = {
  shippingCost: 70,
  shippingCostByGovernorate: { "القاهرة": 70, "الجيزة": 65 },
  freeShippingThreshold: 3000,
  firstOrderEnabled: false,
  firstOrderDiscount: 20,
  nextOrderEmail: { enabled: true, percent: 10 },
  subscriberDiscount: { enabled: false, firstOrderOnly: false, name: "خصم المشتركين", type: "percent", value: 15 },
  subscriberGame: { enabled: false, percent: 10, missPercent: 5, firstOrderOnly: false },
};

const baseInput = {
  orderId: "ORDER-1",
  offersEnvironment: "production",
  governorate: "القاهرة",
  customerEmail: "",
  customerPhone: "",
  promoCode: "",
  customerChoiceGiftSelections: [],
  offerGiftSelections: {},
};

const line = (id, qty = 1, extra = {}) => ({ id, qty, ...extra });

function install({ promotions = {}, docs = {}, subscribers = {} } = {}) {
  const { state } = harness;
  state.docs.clear();
  state.subscribers.clear();
  state.offers = offers;
  for (const [id, product] of Object.entries(products)) state.docs.set(`products/${id}`, product);
  state.docs.set("settings/siteSettings", { promotions: { ...basePromotions, ...promotions } });
  state.docs.set("settings/offerShippingRules_production", {});
  for (const [key, value] of Object.entries(docs)) state.docs.set(key, value);
  for (const [key, value] of Object.entries(subscribers)) state.subscribers.set(key, value);
}

const customerDocs = {
  "Customers/buyer@example.com": { "Total Orders": 3 },
  "Customers/01000000000": { "Total Orders": 3 },
};

const scenarios = [
  { name: "01_single_line_no_code", input: { cartItems: [line("p-shawl")] } },
  { name: "02_three_lines_no_code", input: { cartItems: [line("p-shawl"), line("p-cardigan"), line("p-coat")] } },
  { name: "03_single_line_coupon_offer_code", input: { cartItems: [line("p-shawl")], promoCode: "WWF" } },
  {
    name: "04_single_line_percent_code",
    docs: {
      "promoCodes/SAVE10": { active: true, type: "percent", value: 10, scope: "all", usageType: "unlimited" },
    },
    input: { cartItems: [line("p-shawl")], promoCode: "SAVE10" },
  },
  {
    name: "05_three_lines_percent_code",
    docs: {
      "promoCodes/SAVE10": { active: true, type: "percent", value: 10, scope: "all", usageType: "unlimited" },
    },
    input: { cartItems: [line("p-shawl"), line("p-cardigan"), line("p-coat")], promoCode: "SAVE10" },
  },
  {
    name: "06_first_order_enabled_new_customer",
    promotions: { firstOrderEnabled: true },
    input: { cartItems: [line("p-shawl")], customerEmail: "new@example.com", customerPhone: "01000000001" },
  },
  {
    name: "07_first_order_enabled_returning_customer",
    promotions: { firstOrderEnabled: true },
    docs: customerDocs,
    input: { cartItems: [line("p-shawl")], customerEmail: "buyer@example.com", customerPhone: "01000000000" },
  },
  {
    name: "08_subscriber_game_new_customer",
    promotions: { subscriberGame: { enabled: true, percent: 10, missPercent: 5, firstOrderOnly: false } },
    subscribers: { "Subscribers/gamer@example.com": { fields: { source: { stringValue: "game" }, gameScore: { integerValue: "7" } } } },
    input: { cartItems: [line("p-shawl")], customerEmail: "gamer@example.com", customerPhone: "01000000002" },
  },
  {
    name: "09_subscriber_game_first_order_only_returning",
    promotions: { subscriberGame: { enabled: true, percent: 10, missPercent: 5, firstOrderOnly: true } },
    docs: customerDocs,
    subscribers: { "Subscribers/gamer@example.com": { fields: { source: { stringValue: "game" }, gameScore: { integerValue: "7" } } } },
    input: { cartItems: [line("p-shawl")], customerEmail: "gamer@example.com", customerPhone: "01000000000" },
  },
  {
    name: "10_subscriber_discount_enabled",
    promotions: { subscriberDiscount: { enabled: true, firstOrderOnly: false, name: "خصم المشتركين", type: "percent", value: 15 } },
    subscribers: { "Subscribers/fan@example.com": { fields: { source: { stringValue: "footer" } } } },
    input: { cartItems: [line("p-shawl")], customerEmail: "fan@example.com", customerPhone: "01000000003" },
  },
  {
    name: "11_free_shipping_threshold",
    input: { cartItems: [line("p-coat", 3)] },
  },
  {
    name: "12_governorate_shipping",
    input: { cartItems: [line("p-cardigan")], governorate: "الجيزة" },
  },
  { name: "13_hidden_product", input: { cartItems: [line("p-hidden")] } },
  { name: "14_redirected_product", input: { cartItems: [line("p-old")] } },
  { name: "15_handle_lookup", input: { cartItems: [line("summer-dress")] } },
  { name: "16_unknown_code_error", input: { cartItems: [line("p-shawl")], promoCode: "NOPE" } },
  {
    name: "17_first_order_only_code_returning_customer",
    docs: {
      ...customerDocs,
      "promoCodes/WELCOME": { active: true, type: "percent", value: 10, scope: "all", firstOrderOnly: true, usageType: "unlimited" },
    },
    input: { cartItems: [line("p-shawl")], promoCode: "WELCOME", customerEmail: "buyer@example.com", customerPhone: "01000000000" },
  },
  { name: "18_missing_product_error", input: { cartItems: [line("ghost")] } },
  { name: "19_invalid_qty_error", input: { cartItems: [line("p-shawl", 0)] } },
  { name: "20_qty_error_before_missing_product", input: { cartItems: [line("p-shawl", 0), line("ghost")] } },
  { name: "21_missing_product_before_qty_error", input: { cartItems: [line("ghost"), line("p-shawl", 0)] } },
  { name: "22_variant_mismatch_error", input: { cartItems: [line("p-shawl", 1, { selectedColor: "أحمر" })] } },
  {
    name: "23_offer_wins_over_coupon_code",
    input: { cartItems: [line("p-shawl"), line("p-cardigan"), line("p-coat")], promoCode: "WWF" },
  },
  {
    name: "24_bundle_free_shipping",
    docs: {
      "products/p-bundle": {
        handle: "bundle-set",
        title: "طقم",
        price: 1500,
        status: "Active",
        variants: [],
        images: [],
        metafields: { bundleFreeShipping: "true" },
      },
    },
    input: { cartItems: [line("p-bundle")] },
  },
  {
    name: "25_no_first_order_check_needed_with_code_and_game_off",
    docs: {
      "promoCodes/SAVE10": { active: true, type: "percent", value: 10, scope: "all", usageType: "unlimited" },
    },
    input: { cartItems: [line("p-shawl")], promoCode: "SAVE10", customerEmail: "buyer@example.com", customerPhone: "01000000000" },
  },
];

// السيناريوهات اللي فحص «أول طلب» فيها مش مستخدم في أي رقم (كل الإعدادات اللي
// بتقراه مقفولة ومفيش كود) — الفرق الوحيد المسموح فيها هو isFirstOrder true→false.
const FIRST_ORDER_CHECK_SKIPPED = new Set([
  "08_subscriber_game_new_customer",
  "10_subscriber_discount_enabled",
]);

const baseline = JSON.parse(fs.readFileSync(new URL("./fixtures/checkoutQuote.baseline.json", import.meta.url), "utf8"));

function diffPaths(before, after, path = "") {
  if (before === after) return [];
  if (typeof before !== typeof after || before === null || after === null) return [path || "/"];
  if (Array.isArray(before) || Array.isArray(after)) {
    if (!Array.isArray(before) || !Array.isArray(after)) return [path || "/"];
    if (before.length !== after.length) return [path || "/"];
    return before.flatMap((value, index) => diffPaths(value, after[index], `${path}[${index}]`));
  }
  if (typeof before === "object") {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].flatMap((key) => diffPaths(before[key], after[key], path ? `${path}.${key}` : key));
  }
  return [path || "/"];
}

const results = {};

describe("checkout quote equivalence matrix", () => {
  beforeEach(() => {
    for (const key of Object.keys(harness)) {
      if (typeof harness[key]?.mockClear === "function") harness[key].mockClear();
    }
  });

  for (const scenario of scenarios) {
    it(scenario.name, async () => {
      install({ promotions: scenario.promotions, docs: scenario.docs, subscribers: scenario.subscribers });
      let output;
      try {
        output = await createServerCheckoutQuote({ ...baseInput, ...scenario.input });
      } catch (error) {
        output = { error: { name: error?.name, status: error?.status, message: error?.message } };
      }
      results[scenario.name] = output;

      const expected = baseline[scenario.name];
      expect(expected, `no baseline for ${scenario.name}`).toBeDefined();

      if (FIRST_ORDER_CHECK_SKIPPED.has(scenario.name)) {
        // نفس كل حاجة بالظبط، ما عدا علم isFirstOrder اللي بقى false لأن الفحص اتخطى.
        expect(output.isFirstOrder).toBe(false);
        expect(expected.isFirstOrder).toBe(true);
        const { isFirstOrder: _after, ...restAfter } = output;
        const { isFirstOrder: _before, ...restBefore } = expected;
        expect(diffPaths(restBefore, restAfter)).toEqual([]);
        return;
      }

      expect(diffPaths(expected, output)).toEqual([]);
    });
  }
});

afterAll(() => {
  const target = process.env.QUOTE_DUMP_PATH;
  if (target) fs.writeFileSync(target, JSON.stringify(results, null, 1));
});
