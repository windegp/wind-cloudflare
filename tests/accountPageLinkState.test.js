// حالة الربط المجهولة على صفحة /account: مش «غير مربوط»، ومفيش قراءة خام
// لطلبات جوجل، ومفيش بدء ربط لحد ما القراءة تنجح.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const PHONE = "01026628476";
const SUB = "109876543210987654321";

const h = vi.hoisted(() => ({
  session: { data: { googleSub: "109876543210987654321", email: "m@x.com", name: "منى" } },
  link: { googleSub: "109876543210987654321", phone: "01026628476", linked: false, status: "unavailable" },
  docs: [],
  captured: { props: null },
  profileThrows: false,
  listGoogleOrders: vi.fn(async () => [{ id: "RAW", data: { "Order Number": 1 } }]),
}));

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
vi.mock("@/app/account/RevokeAllSessionsButton", () => ({ default: () => null }));
vi.mock("@/app/account/GoogleAccount", () => ({
  default: (props) => { h.captured.props = props; return React.createElement("div", null, "account"); },
}));
vi.mock("@/lib/googleProfile", () => ({
  readProfile: async () => {
    if (h.profileThrows) throw Object.assign(new Error("link_unavailable"), { code: "link_unavailable" });
    return { firstName: "منى", phone: PHONE, address: "شارع" };
  },
  listGoogleOrders: (...args) => h.listGoogleOrders(...args),
}));
vi.mock("@/lib/accountLink", () => ({ readAccountLink: async () => h.link }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: { get: async () => null, query: async () => h.docs, commit: async () => {} },
  OrderStoreError: class OrderStoreError extends Error {},
}));
vi.mock("@/lib/accountOrders", async () => {
  const actual = await vi.importActual("@/lib/accountOrders");
  return {
    ...actual,
    listAccountOrders: vi.fn(async () => ({ orders: [], nextCursor: null })),
    listAllAccountOrders: vi.fn(async () => ({ orders: [], error: "", capped: false })),
    readAccountCreatedAtDetailed: vi.fn(async () => ({ value: null, error: "", detail: "" })),
    resolveAccountDateMs: vi.fn(async () => ({ ms: Date.parse("2026-01-01T00:00:00Z"), source: "stored" })),
  };
});

const { default: AccountPage } = await import("@/app/account/page");
const params = { searchParams: Promise.resolve({}) };

describe("حالة الربط المجهولة", () => {
  it("جلسة جوجل: الحالة «تعذّر التحقق»، ومفيش قراءة خام للطلبات", async () => {
    h.session = { data: { googleSub: SUB, email: "m@x.com", name: "منى" } };
    h.link = { googleSub: SUB, phone: null, linked: false, status: "unavailable" };
    h.listGoogleOrders.mockClear();
    renderToStaticMarkup(await AccountPage(params));
    expect(h.captured.props.link).toMatchObject({ linked: false, unavailable: true });
    expect(h.captured.props.orders).toEqual([]);
    // ممنوع الرجوع لقراءة خام: ممكن يكون مربوط فعلًا فنكشف طلباته.
    expect(h.listGoogleOrders).not.toHaveBeenCalled();
  });

  it("readProfile بترمي link_unavailable (جلسة جوجل): الحالة مجهولة ومفيش قراءة خام", async () => {
    h.session = { data: { googleSub: SUB, email: "m@x.com", name: "منى" } };
    h.link = { googleSub: SUB, phone: null, linked: false, status: "unlinked" };
    h.profileThrows = true;
    h.listGoogleOrders.mockClear();
    try {
      renderToStaticMarkup(await AccountPage(params));
    } finally {
      h.profileThrows = false;
    }
    expect(h.captured.props.link).toMatchObject({ linked: false, unavailable: true });
    expect(h.captured.props.orders).toEqual([]);
    expect(h.listGoogleOrders).not.toHaveBeenCalled();
  });

  it("readProfile بترمي link_unavailable (جلسة رقم): مش «غير مربوط»", async () => {
    h.session = { data: { phone: PHONE } };
    h.link = { googleSub: null, phone: PHONE, linked: false, status: "unlinked" };
    h.profileThrows = true;
    try {
      renderToStaticMarkup(await AccountPage(params));
    } finally {
      h.profileThrows = false;
    }
    expect(h.captured.props.link).toMatchObject({ linked: false, unavailable: true });
  });

  it("جلسة رقم: الحالة «تعذّر التحقق» مش «غير مربوط»", async () => {
    h.session = { data: { phone: PHONE } };
    h.link = { googleSub: null, phone: PHONE, linked: false, status: "unavailable" };
    renderToStaticMarkup(await AccountPage(params));
    expect(h.captured.props.link).toMatchObject({ linked: false, unavailable: true });
    expect(h.captured.props.link.unavailable).toBe(true);
  });
});
