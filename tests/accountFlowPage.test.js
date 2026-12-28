// صفحة الحساب الموحّدة: فورم واحد + زر جوجل، والكود تأكيد داخلي في الفورم.
// والطلبات ما تظهرش إلا لما الهوية تتطابق (رقم متحقق + بريد مطابق).
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const PHONE = "01026628476";
const SUB = "109876543210987654321";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();

const h = vi.hoisted(() => ({ session: null, docs: new Map(), listAccountOrders: vi.fn(), subOrderRows: vi.fn(), listOrdersByEmail: vi.fn() }));

// السلة سياق عميل: صفحة الحساب بتستورده عبر زر «إعادة الطلب» فقط،
// والاختبار بيرسم سيرفر — فبيتكفي بديل بلا حالة.
vi.mock("@/context/CartContext", () => ({ useCart: () => ({ addToCart: () => {} }) }));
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
    listOrdersByEmail: (...args) => h.listOrdersByEmail(...args),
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
  h.listOrdersByEmail.mockReset().mockResolvedValue([]);
});

describe("زائر جديد", () => {
  const render = (query = {}) => AccountPage({ searchParams: Promise.resolve(query) }).then((page) => renderToStaticMarkup(page));

  it("شاشة دخول واحدة بالبريد: خانة بريد بسهم، وتحتها «أو» ثم جوجل — بلا كلمة مرور", async () => {
    const html = await render();
    expect(html).toContain("تسجيل الدخول");
    expect(html).toContain("أدخل بريدك الإلكتروني وسنرسل إليك رمز تحقق");
    expect(html).toContain("البريد الإلكتروني");
    // السهم جوّا الخانة هو اللي بيرسل، مفيش زرار تحتها.
    expect(html).toContain('aria-label="متابعة"');
    expect(html).not.toContain("إرسال الرمز");
    // قرار المالك: كلمة المرور اتشالت من الشاشة، ومسارها فضل في الـAPI.
    expect(html).not.toContain("كلمة المرور");
    // «أو» في سطر لوحدها فوق زر Google (تخطيط ٢٠٢٦-١٢-٢٨).
    expect(html).toContain(">أو<");
    expect(html).toContain('data-google-action="signin"');
    expect(html).not.toContain("/logo.png");
    expect(html).not.toContain("طلباتي");
    expect(h.listAccountOrders).not.toHaveBeenCalled();
  });

  it("التسجيل يفتح فورم الملف بكلمة مرور، وبلا كود واتساب", async () => {
    const html = await render({ mode: "signup" });
    expect(html).toContain("بياناتك");
    expect(html).toContain("كلمة المرور");
    expect(html).toContain("إنشاء الحساب");
    expect(html).not.toContain("أرسل الكود");
    expect(html).not.toContain("أكّد رقمك بكود واتساب");
  });

  it("إعادة التعيين ليها شاشتها: طلب رابط بالبريد", async () => {
    const html = await render({ mode: "reset" });
    expect(html).toContain("إعادة تعيين كلمة المرور");
    expect(html).toContain("أرسل رابط إعادة التعيين");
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

describe("جلسة بريد متحقَّق بكود", () => {
  it("بتشوف طلبات البريد المسجَّلة على نفس البريد، وما بتقراش طلبات الأرقام", async () => {
    h.session = { data: { method: "email", email: "m@x.com", emailVerifiedAt: Date.now() } };
    h.listOrdersByEmail.mockResolvedValue([order({ id: "E-1", orderNumber: 1902 })]);
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listOrdersByEmail).toHaveBeenCalledWith("m@x.com");
    expect(h.listAccountOrders).not.toHaveBeenCalled();
    expect(html).toContain("1902");
    // مفيش رقم في الجلسة ⇒ مفيش مطالبة بتأكيده.
    expect(html).not.toContain("تأكيد رقم الهاتف بكود واتساب");
  });

  it("جلسة بريد بلا وقت تحقق = مفيش طلبات ولا قراءة", async () => {
    h.session = { data: { method: "email", email: "m@x.com" } };
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listOrdersByEmail).not.toHaveBeenCalled();
    expect(html).not.toContain("1902");
  });
});

describe("جلسة رقم متحققة", () => {
  it("البريد مطابق: الطلبات تظهر", async () => {
    h.session = { data: { phone: PHONE, email: "m@x.com" } };
    h.docs.set(`Customers/${PHONE}`, { Phone: PHONE, accountPhone: PHONE, Email: "m@x.com", accountCreatedAt: daysAgo(30) });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listAccountOrders).toHaveBeenCalled();
    expect(html).toContain("طلب رقم 1902");
    expect(html).toContain("الطلبات");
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
    // قرار المالك: تبويبان فقط في منطقة الحساب.
    expect(html).toContain("الملف الشخصي");
    expect(html).not.toContain("الإعدادات");
    expect(html).not.toContain("أرسل الكود");
    // الرقم مؤكَّد ⇒ مفيش مدخل تأكيد في تاب بياناتي.
    expect(html).not.toContain("تأكيد رقم الهاتف بكود واتساب");
  });
});

describe("جلسة بكلمة مرور", () => {
  const accountId = "islam@example.com";
  const credential = (data = {}) => {
    h.docs.set(`WindAccountCredentials/${accountId}`, {
      email: accountId, phone: "01055351494", emailVerifiedAt: null, phoneVerifiedAt: null, ...data,
    });
    // ملف كامل: العميل بيشوف صفحته الرئيسية (والطلبات) مش الفورم.
    h.docs.set(`WindAccountProfiles/${accountId}`, { firstName: "إسلام", address: "شارع ٩", governorate: "القاهرة" });
  };

  it("قبل أي تأكيد: بيشوف ملفه وتنبيهًا رسميًا، ومفيش طلبات ولا قراءة", async () => {
    credential();
    h.session = { data: { method: "password", accountId, email: accountId, phone: "01055351494" } };
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("سجل الطلبات يظهر بعد تأكيد بريدك الإلكتروني");
    expect(html).not.toContain("طلب #");
    expect(h.listAccountOrders).not.toHaveBeenCalled();
    expect(h.listOrdersByEmail).not.toHaveBeenCalled();
  });

  it("بعد تأكيد البريد: طلباته المسجَّلة على نفس البريد تظهر", async () => {
    credential({ emailVerifiedAt: Date.now() });
    h.session = { data: { method: "password", accountId, email: accountId, phone: "" } };
    h.listOrdersByEmail.mockResolvedValue([order()]);
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listOrdersByEmail).toHaveBeenCalledWith(accountId);
    expect(html).toContain("1902");
    expect(html).not.toContain("سجل الطلبات يظهر بعد تأكيد");
  });

  it("بعد تأكيد الرقم: مسار الهاتف المعتاد (نفس قواعد التعتيم)", async () => {
    credential({ phoneVerifiedAt: Date.now() });
    h.session = { data: { method: "password", accountId, email: accountId, phone: "01055351494" } };
    h.docs.set(`Customers/01055351494`, { Phone: "01055351494", accountPhone: "01055351494", Email: accountId, accountCreatedAt: daysAgo(30) });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(h.listAccountOrders).toHaveBeenCalled();
    expect(html).toContain("1902");
  });
});
