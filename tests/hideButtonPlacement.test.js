// زر «إخفاء الطلب» لازم يظهر في كل قوائم الطلبات الكاملة، وما يظهرش على صف معتّم.
// القوائم التلاتة: طلبات جوجل داخل بطاقة الحساب، طلبات الرقم داخل البطاقة،
// وطلبات جوجل المرتبط في صفحة الحساب (فرع الهاتف).
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({ props: null, docs: new Map() }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "token" }) }) }));
vi.mock("next/navigation", () => ({
  redirect: () => { throw new Error("redirect"); },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("@/lib/accountFlags", () => ({ isAccountOtpEnabled: () => true }));
vi.mock("@/lib/customerSession", () => ({
  SESSION_COOKIE: "wind_account", sessionIsValid: () => true, verifySessionToken: async () => ({ sessionId: "s1" }),
}));
vi.mock("@/lib/otpStore", () => ({ readSession: async () => ({ data: { phone: "01026628476" } }) }));
vi.mock("@/components/account/LogoutButton", () => ({ default: () => null }));
vi.mock("@/app/account/RevokeAllSessionsButton", () => ({ default: () => null }));
vi.mock("@/app/account/GoogleAccount", () => ({
  default: (props) => { h.props = props; return React.createElement("div", null, "account"); },
  GoogleOrders: () => null,
  PhoneOrderRows: () => null,
}));
vi.mock("@/lib/googleProfile", () => ({
  readProfile: async () => ({ firstName: "منى", phone: "01026628476", address: "شارع" }),
  listGoogleOrders: async () => [],
}));
vi.mock("@/lib/accountLink", () => ({
  readAccountLink: async () => ({ googleSub: "1234567890", phone: "01026628476", linked: true, status: "linked" }),
}));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: async (c, id) => { const row = h.docs.get(`${c}/${id}`); return row ? { id, data: { ...row }, version: "v1" } : null; },
    query: async () => [],
    commit: async () => {},
  },
  OrderStoreError: class OrderStoreError extends Error {},
}));
vi.mock("@/lib/accountOrders", async () => {
  const actual = await vi.importActual("@/lib/accountOrders");
  const masked = { id: "masked-1", masked: true, total: 900, currency: "EGP", createdAtMs: Date.now() - 9e8, createdAtLabel: "١ ديسمبر ٢٠٢٦" };
  const visible = { id: "WIND-1902", masked: false, orderNumber: 1902, status: "paid", items: [], total: 1340, currency: "EGP", createdAtMs: Date.now() - 1e8, createdAtLabel: "٢٠ ديسمبر ٢٠٢٦" };
  return {
    ...actual,
    listAccountOrders: vi.fn(async () => ({ orders: [], nextCursor: null })),
    listAllAccountOrders: vi.fn(async () => ({ orders: [], error: "", capped: false })),
    listHiddenOrders: vi.fn(async () => []),
    subOrderRows: vi.fn(async () => [masked, visible]),
  };
});

const { default: AccountPage } = await import("@/app/account/page");
const { GoogleOrders, PhoneOrderRows } = await vi.importActual("@/app/account/GoogleAccount");

const HIDE_LABEL = "إخفاء الطلب";
const count = (html, needle) => html.split(needle).length - 1;

const maskedRow = { id: "masked-1", masked: true, total: 900, createdAtLabel: "١ ديسمبر ٢٠٢٦", createdAtMs: 1 };
const visibleRow = {
  id: "WIND-1902", masked: false, total: 1340,
  data: { "Order Number": 1902, "Financial Status": "paid", Total: 1340, Shipping: 0, lineItems: [{ title: "قميص" }] },
};

beforeEach(() => { h.props = null; h.docs.clear(); });

describe("طلبات جوجل داخل بطاقة الحساب (GoogleOrders)", () => {
  it("زر الإخفاء للصف الظاهر فقط، ومش للصف المعتّم", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleOrders, { orders: [maskedRow, visibleRow] }));
    expect(count(html, HIDE_LABEL)).toBe(1);
    // الصف الظاهر هو اللي فيه الزرار
    const visibleBlock = html.slice(html.indexOf("طلب #1902"));
    expect(visibleBlock).toContain(HIDE_LABEL);
    // والمعتّم ما فيهوش
    const maskedBlock = html.slice(0, html.indexOf("طلب #1902"));
    expect(maskedBlock).toContain("طلب سابق على حسابك");
    expect(maskedBlock).not.toContain(HIDE_LABEL);
  });
});

describe("طلبات الرقم داخل بطاقة الحساب (PhoneOrderRows)", () => {
  it("زر الإخفاء للصف الظاهر فقط، ومش للصف المعتّم", () => {
    const phoneVisible = { id: "WIND-1903", masked: false, orderNumber: 1903, total: 700 };
    const phoneMasked = { id: "masked-2", masked: true, orderNumber: null, total: 400 };
    const html = renderToStaticMarkup(React.createElement(PhoneOrderRows, { orders: [phoneMasked, phoneVisible] }));
    expect(count(html, HIDE_LABEL)).toBe(1);
    expect(html.slice(html.indexOf("طلب #1903"))).toContain(HIDE_LABEL);
    expect(html.slice(0, html.indexOf("طلب #1903"))).toContain("طلب مرتبط برقمك المؤكد");
    expect(html.slice(0, html.indexOf("طلب #1903"))).not.toContain(HIDE_LABEL);
  });

  it("مفيش صفوف ⇒ مفيش زر", () => {
    expect(renderToStaticMarkup(React.createElement(PhoneOrderRows, { orders: [] }))).not.toContain(HIDE_LABEL);
  });
});

describe("طلبات جوجل المرتبط في صفحة الحساب (linkedOrders)", () => {
  // إصلاح `accountDateMs`: كان `accountDate` جوّا `try`، واستخدامه هنا كان
  // بيرمي ReferenceError بيتلقط في صمت، فالقسم ما كانش يظهر أصلًا. الاختبار ده
  // بيثبت إن القسم بيرندر بصفوفه — مش بس إن الزر موجود.
  it("القسم بيظهر بصفوفه في فرع الهاتف", async () => {
    const html = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("طلبات حساب Google المرتبط");
    expect(html).toContain("طلب رقم 1902");
    expect(html).toContain("طلب سابق على حسابك");
  });

  it("زر الإخفاء للطلب الظاهر فقط، ومش للطلب المعتّم", async () => {
    const html = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("طلبات حساب Google المرتبط");
    expect(count(html, HIDE_LABEL)).toBe(1);
  });
});
