// وضع الاختبار على المسار المؤجّل: نافذة مفتوحة + نفس هوية الشيك أوت
// = طلب تجريبي (صفر رقم، صفر عدّاد، خارج الإحصاءات). أي شيء آخر = طلب
// حقيقي زي ما كان بالظبط.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/kashierOrderLookup", async (importOriginal) => ({
  ...(await importOriginal()),
  lookupKashierOrder: vi.fn(async () => ({ outcome: "failed" })),
}));
import { persistVerifiedCheckout, CHECKOUT_ATTEMPTS, ORDER_NUMBER_COLLECTION } from "@/lib/durableCheckout";
import { buildTestModeState, TEST_MODE_COLLECTION, TEST_MODE_DOC_ID } from "@/lib/testMode";
import { isCountedOrder } from "@/lib/liveStats";

const quote = {
  subtotal: 1000, discount: 0, shipping: 70, total: 1070,
  cartItems: [{ id: "A", qty: 1 }],
  lineItems: [{ productId: "A", price: 1000, quantity: 1 }],
  customerIdentity: { email: "buyer@example.com", phone: "01012345678", governorate: "Cairo" },
};
const input = {
  orderId: "WIND-D-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  paymentMethod: "cod", quoteToken: "signed",
  formData: { email: "Buyer@Example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo" },
};

let store, docs, verify, versions, serial;
beforeEach(() => {
  docs = new Map(); versions = new Map(); serial = 0;
  verify = vi.fn(async () => structuredClone(quote));
  store = {
    get: vi.fn(async (c, id) => docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) || "seed" } : null),
    query: vi.fn(async () => []),
    commit: vi.fn(async writes => {
      if (writes.some(w => (w.create && docs.has(`${w.collection}/${w.id}`)) || (w.version && versions.get(`${w.collection}/${w.id}`) !== w.version))) {
        throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      }
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        docs.set(key, w.merge && docs.has(key) ? { ...docs.get(key), ...structuredClone(w.data) } : structuredClone(w.data));
        versions.set(key, String(++serial));
      }
    }),
  };
});

async function armWindow({ phone, email, until } = {}) {
  const state = await buildTestModeState({ phone: phone ?? "01012345678", email: email ?? "buyer@example.com", armedBy: "owner" });
  docs.set(`${TEST_MODE_COLLECTION}/${TEST_MODE_DOC_ID}`, { ...state, ...(until ? { enabledUntil: until } : {}) });
  versions.set(`${TEST_MODE_COLLECTION}/${TEST_MODE_DOC_ID}`, "seed");
}

const run = (over = {}) => persistVerifiedCheckout({ ...input, ...over }, { store, verify, now: () => new Date("2026-12-28T14:00:00Z") });

describe("وضع الاختبار على المسار المؤجّل", () => {
  it("نافذة مفتوحة ونفس الهوية: ما بيستهلكش رقم طلب", async () => {
    await armWindow();
    const receipt = await run();
    expect(receipt).toMatchObject({ persisted: true, status: "confirmed" });
    expect(receipt).not.toHaveProperty("orderNumber");
    expect(store.get.mock.calls.some(([c]) => c === ORDER_NUMBER_COLLECTION)).toBe(false);
    expect(docs.get(`Orders/${input.orderId}`)).toMatchObject({ isTest: true });
    expect(docs.get(`Orders/${input.orderId}`)).not.toHaveProperty("Order Number");
  });

  it("ما بيزوّدش عدّاد الطلبات ولا بيضيف مهمة عدّادات", async () => {
    await armWindow();
    await run();
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`)).toMatchObject({ isTest: true });
    expect([...docs.keys()].some((k) => k.endsWith(".customer_counters"))).toBe(false);
    expect(docs.has("settings/siteSettings")).toBe(false);
  });

  it("الطلب التجريبي خارج عدّ الإحصاءات", async () => {
    await armWindow();
    await run();
    expect(isCountedOrder(docs.get(`Orders/${input.orderId}`))).toBe(false);
  });

  it("نافذة مقفولة أو هوية مختلفة: الطلب يفضل حقيقي بالرقم والعدّاد", async () => {
    await armWindow({ until: Date.now() - 1000 });
    const expired = await run();
    expect(expired).toMatchObject({ persisted: true });
    expect(expired.orderNumber).toBe(1851);
    expect(docs.get(`Orders/${input.orderId}`)).not.toHaveProperty("isTest");

    docs.clear(); versions.clear();
    await armWindow({ phone: "01099999999", email: "other@example.com" });
    const other = await run({ orderId: "WIND-D-bbbbbbbb-cccc-4ddd-8eee-ffffffffffff" });
    expect(other.orderNumber).toBe(1851);
    expect(docs.get("Orders/WIND-D-bbbbbbbb-cccc-4ddd-8eee-ffffffffffff")).not.toHaveProperty("isTest");
  });
});
