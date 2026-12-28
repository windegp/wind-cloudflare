// صفحة الحساب الموحّدة: فورم واحد + زر جوجل، والكود تأكيد داخلي في الفورم.
// والطلبات ما تظهرش إلا لما الهوية تتطابق (رقم متحقق + بريد مطابق).
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const PHONE = "01026628476";
const SUB = "109876543210987654321";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();

const h = vi.hoisted(() => ({ session: null, docs: new Map(), listAccountOrders: vi.fn(), subOrderRows: vi.fn() }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "token" }) }) }));
vi.mock("next/navigation", () => ({
  redirect: () => { throw new Error("redirect"); },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("@/lib/accountFlags", () => ({ isAccountOtpEnabled: () => true }));
vi.mock("@/lib/customerSession", () => ({
  SESSION_COOKIE: "wind_account",
  sessionIsValid: () => true,
  verifySessionToken: async () => ({ sessionId: "s1" }),
}));
vi.mock("@/lib/otpStore", () => ({ readSession: async () => h.session }));
vi.mock("@/components/account/LogoutButton", () => ({ default: () => null }));
vi.mock("@/lib/googleProfile", () => ({
  readProfile: async (session) => ({ firstName: "منى", phone: PHONE, address: "شارع ٩", governorate: "القاهرة", city: "مدينة نصر", email: session?.email || "" }),
  listGoogleOrders: async () => [],
}));
vi.mock("@/lib/accountOrders", async () => {
  const actual = await vi.importActual("@/lib/accountOrders");
  return {
    ...actual,
    readAccountCreatedAtDetailed: async () => ({ value: daysAgo(30), state: "ok", error: "", detail: "" }),
    resolveAccountDateMs: async () => ({ ms: Date.parse(daysAgo(30)), source: "stored" }),
    listAccountOrders: (...args) => h.listAccountOrders(...args),
    listAllAccountOrders: async () => ({ orders: [], error: "", capped: false }),
    listHiddenOrders: async () => [],
    subOrderRows: (...args) => h.subOrderRows(...args),
  };
});
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: async (c, id) => (h.docs.has(`${c}/${id}`) ? { id, data: { ...h.docs.get(`${c}/${id}`) }, version: "v1" } : null),
    query: async (collection, options = {}) => {
      const filter = options.filters?.[0];
      return [...h.docs.entries()]
        .filter(([key]) => key.startsWith(`${collection}/`))
        .map(([key, data]) => ({ id: key.slice(collection.length + 1), data: { ...data } }))
        .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value));
    },
    commit: async () => {},
  },
  OrderStoreError: class OrderStoreError extends Error {},
}));

const { default: AccountPage } = await import("@/app/account/page");
const params = { searchParams: Promise.resolve({}) };

const order = (overrides = {}) => ({
  id: "WIND-1902", orderNumber: 1902, masked: false, status: "paid", total: 800, currency: "EGP",
  createdAtMs: Date.parse(daysAgo(2)), subtotal: 0, shipping: 0, discount: 0, discountLabel: "",
  items: [{ title: "قميص كتان", quantity: 1, price: 800 }], ...overrides,
});

beforeEach(() => {
  h.docs.clear();
  h.session = null;
  h.listAccountOrders.mockReset().mockResolvedValue({ orders: [order()], nextCursor: null });
  h.subOrderRows.mockReset().mockResolvedValue([]);
});

describe("زائر جديد", () => {
  it("فورم واحد + زر جوجل، ومفيش طلبات ولا تحويل لصفحة دخول", async () => {
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("بياناتك");
    expect(html).toContain("رقم الهاتف");
    expect(html).toContain("البريد الإلكتروني");
    expect(html).not.toContain("طلباتي");
    expect(html).not.toContain("طلب #");
    expect(h.listAccountOrders).not.toHaveBeenCalled();
  });

  it("الكود تأكيد داخلي في الفورم: زرار «أرسل الكود» جوّاه، ومفيش خطوة منفصلة", async () => {
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("أرسل الكود");
    expect(html).toContain("أكّد رقمك بكود واتساب");
    // مفيش انتقال لخطوة تانية: خانة الكود مش ظاهرة قبل ما يطلب، والفورم واحد.
    expect(html).not.toContain("كود التحقق");
  });
});

describe("جلسة جوجل", () => {
  const googleOrder = (overrides = {}) => ({
    id: "GWIND-1", masked: false, orderNumber: 1902, status: "paid", total: 800, currency: "EGP",
    createdAtMs: Date.parse(daysAgo(2)), subtotal: 0, shipping: 0, discount: 0, discountLabel: "",
    items: [{ title: "قميص كتان", quantity: 1, price: 800 }], ...overrides,
  });

  it("بتشوف طلباتها المسجَّلة على نفس هوية جوجل، بلا كود واتساب", async () => {
    h.session = { data: { googleSub: SUB, email: "m@x.com" } };
    h.subOrderRows.mockResolvedValue([googleOrder()]);
    const html = renderToStaticMarkup(await AccountPage(params));
    // القراءة بالـsub وحده، ومفيش أي قراءة طلبات رقم.
    expect(h.subOrderRows).toHaveBeenCalledWith(SUB, expect.objectContaining({ ownershipProven: true }));
    expect(h.listAccountOrders).not.toHaveBeenCalled();
    expect(html).toContain("1902");
    expect(html).not.toContain("أرسل الكود");
  });

  it("ما بتشوفش طلبات مربوطة برقم غير متحقق في الجلسة", async () => {
    h.session = { data: { googleSub: SUB, email: "m@x.com" } };
    // طلبات رقم موجودة في المخزن، لكن الجلسة دي جلسة جوجل: ما تتقراش أصلًا.
    h.listAccountOrders.mockResolvedValue({ orders: [order({ id: "PHONE-1", orderNumber: 1873 })], nextCursor: null });
    h.subOrderRows.mockResolvedValue([]);
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listAccountOrders).not.toHaveBeenCalled();
    expect(html).not.toContain("1873");
  });

  it("ما بتفتحش طلبات عميل تاني: القراءة بالـsub بتاع الجلسة وحده", async () => {
    h.session = { data: { googleSub: SUB, email: "m@x.com" } };
    h.subOrderRows.mockImplementation(async (sub) => (sub === SUB ? [] : [googleOrder({ id: "OTHER-1", orderNumber: 1999 })]));
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.subOrderRows.mock.calls.every(([sub]) => sub === SUB)).toBe(true);
    expect(html).not.toContain("1999");
  });
});

describe("جلسة رقم متحققة", () => {
  it("البريد مطابق: الطلبات تظهر", async () => {
    h.session = { data: { phone: PHONE, email: "m@x.com" } };
    h.docs.set(`Customers/${PHONE}`, { Phone: PHONE, accountPhone: PHONE, Email: "m@x.com", accountCreatedAt: daysAgo(30) });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listAccountOrders).toHaveBeenCalled();
    expect(html).toContain("طلب رقم 1902");
    expect(html).toContain("طلباتي");
  });

  it("رقم معاد تدويره (بريد مختلف): مفيش طلبات ولا قراءة أصلاً", async () => {
    h.session = { data: { phone: PHONE, email: "new@x.com" } };
    h.docs.set(`Customers/${PHONE}`, { Phone: PHONE, accountPhone: PHONE, Email: "old@x.com", accountCreatedAt: daysAgo(30) });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listAccountOrders).not.toHaveBeenCalled();
    expect(html).not.toContain("طلب #");
    expect(html).toContain("مفيش طلبات سابقة على الحساب ده");
  });

  it("رقمه مؤكَّد: خانة الكود مش ظاهرة في الفورم", async () => {
    h.session = { data: { phone: PHONE, email: "m@x.com" } };
    h.docs.set(`Customers/${PHONE}`, { Phone: PHONE, accountPhone: PHONE, Email: "m@x.com", accountCreatedAt: daysAgo(30) });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("رقم الهاتف المؤكد");
    expect(html).not.toContain("أرسل الكود");
  });
});
