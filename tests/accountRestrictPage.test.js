// حالة تاريخ الحساب المجهولة توصل للواجهة، والرسالة تظهر، ومفيش تفاصيل طلب
// معتّم في props.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const PHONE = "01026628476";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();

const h = vi.hoisted(() => ({ captured: { props: null }, docs: new Map() }));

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
vi.mock("@/lib/otpStore", () => ({ readSession: async () => ({ data: { phone: "01026628476" } }) }));
vi.mock("@/components/account/LogoutButton", () => ({ default: () => null }));
vi.mock("@/app/account/RevokeAllSessionsButton", () => ({ default: () => null }));
vi.mock("@/app/account/GoogleAccount", () => ({
  default: (props) => { h.captured.props = props; return React.createElement("div", null, "account"); },
}));
vi.mock("@/lib/googleProfile", () => ({
  readProfile: async () => ({ firstName: "منى", phone: "01026628476", address: "شارع" }),
  listGoogleOrders: async () => [],
}));
vi.mock("@/lib/accountLink", () => ({
  readAccountLink: async () => ({ googleSub: null, phone: "01026628476", linked: false, status: "unlinked" }),
}));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: async (collection, id) => {
      const row = h.docs.get(`${collection}/${id}`);
      return row ? { id, data: { ...row }, version: "v1" } : null;
    },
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
vi.mock("@/lib/accountOrders", async () => {
  const actual = await vi.importActual("@/lib/accountOrders");
  return {
    ...actual,
    listAccountOrders: vi.fn(async () => ({
      orders: [{ id: "masked-abc", masked: true, orderNumber: null, status: "", items: [], total: 100, currency: "EGP", createdAtMs: Date.now() }],
      nextCursor: null,
    })),
    listAllAccountOrders: vi.fn(async () => ({ orders: [], error: "", capped: false })),
    subOrderRows: vi.fn(async () => []),
  };
});

const { default: AccountPage } = await import("@/app/account/page");
const { default: GoogleAccount } = await vi.importActual("@/app/account/GoogleAccount");

const params = { searchParams: Promise.resolve({}) };

describe("صفحة الحساب مع تعارض تاريخ الحساب", () => {
  it("بتبعت accountDateState=ambiguous، والصف المعتّم بلا أي تفاصيل في props", async () => {
    h.docs.set(`Customers/${PHONE}`, { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: daysAgo(30) });
    h.docs.set(`Customers/dup@example.com`, { Email: "dup@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
    renderToStaticMarkup(await AccountPage(params));
    expect(h.captured.props.accountDateState).toBe("ambiguous");
    const masked = h.captured.props.orders[0];
    expect(masked).toMatchObject({ masked: true, orderNumber: null, status: "", items: [] });
    expect(masked).not.toHaveProperty("data");
  });
});

describe("رسالة تاريخ الحساب في الواجهة", () => {
  const order = { id: "masked-abc", masked: true, total: 100, currency: "EGP", createdAtMs: Date.now(), createdAtLabel: "١ ديسمبر ٢٠٢٦" };
  const initial = { firstName: "منى", phone: "0102••••476", address: "شارع", governorate: "القاهرة", city: "القاهرة", birthdate: "1995-04-02" };

  it("بتظهر لما الحالة مش ok وفيه صفوف", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial, email: "m@x.com", byPhone: true, link: { linked: false, phoneMasked: "" },
      accountDateState: "ambiguous", phoneOrders: [order], orders: [order], logout: null,
    }));
    expect(html).toContain("تعذّر التحقق من تاريخ حسابك.");
  });

  it("بطاقة آخر طلب معتّم بلا تفاصيل ولا تعطّل", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial, email: "m@x.com", byPhone: false, link: { linked: true, phoneMasked: "0102••••476" },
      accountDateState: "ok", orders: [order], phoneOrders: [], logout: null,
    }));
    expect(html).toContain("طلب سابق على حسابك");
    expect(html).toContain("100 ج.م");
    expect(html).not.toContain("Order Number");
  });

  it("مش بتظهر في الحالة الطبيعية ولا لما مفيش طلبات", () => {
    const ok = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial, email: "m@x.com", byPhone: true, link: { linked: false, phoneMasked: "" },
      accountDateState: "ok", phoneOrders: [order], orders: [order], logout: null,
    }));
    expect(ok).not.toContain("تعذّر التحقق من تاريخ حسابك.");
    const empty = renderToStaticMarkup(React.createElement(GoogleAccount, {
      initial, email: "m@x.com", byPhone: true, link: { linked: false, phoneMasked: "" },
      accountDateState: "ambiguous", phoneOrders: [], orders: [], logout: null,
    }));
    expect(empty).not.toContain("تعذّر التحقق من تاريخ حسابك.");
  });
});
