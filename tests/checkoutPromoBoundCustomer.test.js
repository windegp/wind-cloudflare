import { beforeEach, describe, expect, it, vi } from "vitest";

const firestoreMocks = vi.hoisted(() => {
  const state = { docs: new Map(), offers: [] };
  return {
    state,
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
      if (reference.kind === "query") {
        const handleFilter = (reference.constraints || []).find((c) => c.field === "handle");
        const docs = [...state.docs.entries()]
          .filter(([key]) => key.startsWith(`${reference.collection}/`))
          .map(([key, data]) => ({ id: key.slice(reference.collection.length + 1), data: () => data }))
          .filter((productDoc) => !handleFilter || productDoc.data().handle === handleFilter.value)
          .slice(0, 1);
        return { docs, empty: docs.length === 0 };
      }
      return { docs: [], empty: true };
    }),
  };
});

vi.mock("@/lib/firebase", () => ({ getDb: firestoreMocks.getDb }));
vi.mock("firebase/firestore/lite", () => ({
  collection: firestoreMocks.collection,
  doc: firestoreMocks.doc,
  getDoc: firestoreMocks.getDoc,
  getDocs: firestoreMocks.getDocs,
  limit: firestoreMocks.limit,
  query: firestoreMocks.query,
  where: firestoreMocks.where,
}));

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: {
    getData: async (collectionName, id) => firestoreMocks.state.docs.get(`${collectionName}/${id}`) ?? null,
    query: async (collectionName, { filters = [] } = {}) =>
      [...firestoreMocks.state.docs.entries()]
        .filter(([key]) => key.startsWith(`${collectionName}/`))
        .map(([key, data]) => ({ id: key.slice(collectionName.length + 1), data, version: "v1" }))
        .filter((row) => filters.every((f) => (f.op === "EQUAL" ? row.data[f.field] === f.value : true))),
  },
}));

import { createServerCheckoutQuote } from "@/lib/serverCheckoutPricing";

const CART = [{ id: "P1", qty: 1, selectedSize: "M", selectedColor: "black", price: 500 }];

const BOUND_CODE = {
  code: "WINDD3449BF863",
  type: "percent",
  value: 10,
  active: true,
  usageType: "single_use",
  maxUses: 1,
  usedCount: 0,
  usedBy: [],
  scope: "all",
  firstOrderOnly: false,
  boundEmail: "islam@example.com",
  boundPhone: "01055351494",
  source: "next_order_email",
  expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(),
};

async function quoteError(input) {
  try {
    await createServerCheckoutQuote({ cartItems: CART, promoCode: BOUND_CODE.code, ...input });
  } catch (error) {
    return error;
  }
  throw new Error("expected the quote to be rejected");
}

beforeEach(() => {
  firestoreMocks.state.docs.clear();
  firestoreMocks.state.offers = [];
  firestoreMocks.state.docs.set("products/P1", {
    handle: "p1",
    title: "تيشيرت",
    price: 500,
    images: [],
    variants: [{ option1Value: "black", option2Value: "M" }],
  });
  firestoreMocks.state.docs.set("promoCodes/WINDD3449BF863", { ...BOUND_CODE });
});

describe("a code bound to the customer's first order", () => {
  it("asks for the email and phone when both are still empty", async () => {
    const error = await quoteError({});
    expect(error.message).toBe(
      "الكود ده مربوط ببيانات العميل. اكتب البريد الإلكتروني ورقم الموبايل اللي استخدمتهم في طلبك الأول عشان نتأكد إن الكود ليك.",
    );
    expect(error.status).toBe(400);
  });

  it("names only the field that is still missing", async () => {
    const error = await quoteError({ customerEmail: "islam@example.com" });
    expect(error.message).toBe(
      "الكود ده مربوط ببيانات العميل. اكتب رقم الموبايل اللي استخدمتهم في طلبك الأول عشان نتأكد إن الكود ليك.",
    );
  });

  it("says the code belongs to another customer when the details do not match", async () => {
    const wrongEmail = await quoteError({ customerEmail: "someone@else.com", customerPhone: "01055351494" });
    expect(wrongEmail.message).toBe(
      "الكود ده مخصص لعميل تاني. راجع البريد الإلكتروني ورقم الموبايل، لازم يكونوا نفس اللي استخدمتهم في طلبك الأول.",
    );

    const wrongPhone = await quoteError({ customerEmail: "islam@example.com", customerPhone: "01000000000" });
    expect(wrongPhone.message).toBe(wrongEmail.message);
  });

  it("applies the code for the matching customer, whatever the phone formatting", async () => {
    const quote = await createServerCheckoutQuote({
      cartItems: CART,
      promoCode: BOUND_CODE.code,
      customerEmail: "  Islam@Example.com ",
      customerPhone: "+20 105 535 1494",
    });
    expect(quote.appliedPromo?.code).toBe(BOUND_CODE.code);
    expect(quote.discount).toBeGreaterThan(0);
  });

  it("keeps a separate message for a code that does not exist", async () => {
    const error = await quoteError({ promoCode: "NOPE404", customerEmail: "islam@example.com", customerPhone: "01055351494" });
    expect(error.message).toBe("كود الخصم غير معروف — راجع الكود واكتبه تاني.");
  });
});
