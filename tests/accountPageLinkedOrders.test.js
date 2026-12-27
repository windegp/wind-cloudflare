// صفحة /account لجلسة جوجل بعد الربط: طلبات جوجل بتمشي على قواعد العرض نفسها
// (subOrderDocs) — الأقدم من إنشاء حساب الهاتف يظهر معتّمًا، والأحدث طبيعي —
// ومفيش قراءة خام عبر listGoogleOrders بعد الربط.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const PHONE = "01026628476";
const SUB = "109876543210987654321";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_DATE = daysAgo(10);

const h = vi.hoisted(() => ({
  docs: [],
  captured: { props: null },
  listGoogleOrders: vi.fn(),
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
vi.mock("@/lib/otpStore", () => ({ readSession: async () => ({ data: { googleSub: SUB, email: "m@x.com", name: "منى" } }) }));
vi.mock("@/components/account/LogoutButton", () => ({ default: () => null }));
vi.mock("@/app/account/RevokeAllSessionsButton", () => ({ default: () => null }));
vi.mock("@/app/account/GoogleAccount", () => ({
  default: (props) => { h.captured.props = props; return React.createElement("div", null, "account"); },
}));
vi.mock("@/lib/googleProfile", () => ({
  readProfile: async () => ({ firstName: "منى", phone: PHONE, address: "شارع" }),
  listGoogleOrders: (...args) => h.listGoogleOrders(...args),
}));
vi.mock("@/lib/accountLink", () => ({
  readAccountLink: async () => ({ googleSub: SUB, phone: PHONE, linked: true, status: "linked" }),
}));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: async () => null,
    query: async () => h.docs,
    commit: async () => {},
  },
  OrderStoreError: class OrderStoreError extends Error {},
}));
vi.mock("@/lib/accountOrders", async () => {
  const actual = await vi.importActual("@/lib/accountOrders");
  return {
    ...actual,
    listAccountOrders: vi.fn(async () => ({ orders: [], nextCursor: null })),
    listAllAccountOrders: vi.fn(async () => ({ orders: [], error: "", capped: false })),
    readAccountCreatedAtDetailed: vi.fn(async () => ({ value: ACCOUNT_DATE, error: "", detail: "" })),
    resolveAccountDateMs: vi.fn(async () => ({ ms: Date.parse(ACCOUNT_DATE), source: "stored" })),
  };
});

const { default: AccountPage } = await import("@/app/account/page");

const params = { searchParams: Promise.resolve({}) };

describe("صفحة جوجل بعد الربط", () => {
  it("الطلب الأقدم من إنشاء حساب الهاتف معتّم، والأحدث طبيعي", async () => {
    h.listGoogleOrders.mockClear();
    h.docs = [
      {
        id: "GOLD",
        data: {
          "Created at": daysAgo(20), "Order Number": 1500, "Financial Status": "paid", Total: 900,
          lineItems: [{ productTitle: "منتج قديم", quantity: 1 }],
        },
      },
      {
        id: "GNEW",
        data: {
          "Created at": daysAgo(2), "Order Number": 1852, "Financial Status": "pending", Total: 1340,
          lineItems: [{ productTitle: "منتج جديد", quantity: 2 }],
        },
      },
    ];
    renderToStaticMarkup(await AccountPage(params));
    const orders = h.captured.props.orders;
    expect(orders).toHaveLength(2);
    // الأحدث معرّفه الحقيقي، والأقدم معتّم بمعرّف بصمة (مش معرّف المستند).
    expect(orders.find((order) => !order.masked)).toMatchObject({ id: "GNEW", masked: false });
    const masked = orders.find((order) => order.masked);
    expect(masked.id).toMatch(/^masked-/);
    expect(masked.id).not.toBe("GOLD");

    // التنضيف على السيرفر: الصف المعتّم بيوصل بالتاريخ والإجمالي بس.
    expect(masked).toMatchObject({ masked: true, total: 900, currency: "EGP" });
    expect(masked.createdAtLabel).toEqual(expect.any(String));
    expect(masked.createdAtLabel.length).toBeGreaterThan(0);
    expect(masked).not.toHaveProperty("data");
    expect(masked).not.toHaveProperty("orderNumber");
    expect(masked).not.toHaveProperty("status");
    expect(masked).not.toHaveProperty("items");
    expect(JSON.stringify(masked)).not.toContain("1500");
    expect(JSON.stringify(masked)).not.toContain("منتج قديم");

    // الصف العادي بيوصله المستند كامل (رقمه ومنتجاته).
    const open = orders.find((order) => !order.masked);
    expect(open.data["Order Number"]).toBe(1852);

    // مفيش قراءة خام لطلبات جوجل بعد الربط.
    expect(h.listGoogleOrders).not.toHaveBeenCalled();
  });
});
