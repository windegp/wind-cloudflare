// تاريخ حساب غير متحقق (missing / ambiguous / error) ⇒ مفيش مبلغ ولا عملة في أي
// مسار بيرجّع طلبات للعميل، والباقي معتّم زي ما هو. والحالة المتحققة (ok) بتحتفظ
// بسلوكها: الطلب الأقدم من تاريخ الحساب بيعرض إجماليه (تاريخ + إجمالي).
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import {
  listAccountOrders,
  listAllAccountOrders,
  listHiddenOrders,
  readAccountCreatedAtDetailed,
  resolveAccountDateMs,
  subOrderDocs,
  subOrderRows,
} from "@/lib/accountOrders";
import { listGoogleOrders } from "@/lib/googleProfile";
import { linkReview } from "@/lib/accountLink";

const PHONE = "01012345678";
const SUB = "1234567890";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_DATE = daysAgo(30);
const key = (c, id) => `${c}/${id}`;

let docs;
const store = () => ({
  get: async (c, id) => (docs.has(key(c, id)) ? { id, data: structuredClone(docs.get(key(c, id))), version: "v1" } : null),
  getData: async (c, id) => (docs.has(key(c, id)) ? structuredClone(docs.get(key(c, id))) : null),
  query: async (collection, options = {}) => {
    const filter = options.filters?.[0];
    return [...docs.entries()]
      .filter(([k]) => k.startsWith(`${collection}/`))
      .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data), version: "v1" }))
      .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
      .slice(options.offset || 0)
      .slice(0, options.limit || 50);
  },
  commit: async () => {},
});

// نفس المخزن، بس قراءة `Customers` بترمي: الحالة الوحيدة اللي بتطلع `error`.
const brokenCustomerStore = () => {
  const inner = store();
  const guard = (c) => { if (c === "Customers") throw Object.assign(new Error("store_down"), { code: "STORE_DOWN" }); };
  return {
    get: async (c, id) => { guard(c); return inner.get(c, id); },
    getData: async (c, id) => { guard(c); return inner.getData(c, id); },
    query: async (c, options) => { guard(c); return inner.query(c, options); },
    commit: async (...args) => inner.commit(...args),
  };
};

const order = (id, fields = {}) => docs.set(key("Orders", id), {
  Phone: PHONE, "Created at": daysAgo(2), "Financial Status": "paid",
  Total: 8250, Currency: "EGP", "Order Number": 1901,
  lineItems: [{ productTitle: "قميص", quantity: 1, price: 8250 }],
  ...fields,
});

beforeEach(() => {
  docs = new Map();
  order("A");
  order("OLD", { "Created at": daysAgo(90), "Order Number": 1800, Total: 650 });
  order("HIDDEN", { customerHidden: true, Total: 500 });
});

// كل مسار بيرجّع صفوف، مع الحالة المطلوبة.
const paths = ({ amountsHidden, store: useStore = store() }) => [
  ["قائمة الهاتف", () => listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountDateMs: amountsHidden ? null : Date.parse(ACCOUNT_DATE), amountsHidden, store: useStore })],
  ["listAllAccountOrders (مراجعة الربط)", () => listAllAccountOrders({ phone: PHONE, rawPhone: PHONE, accountDateMs: amountsHidden ? null : Date.parse(ACCOUNT_DATE), amountsHidden, store: useStore })],
  ["مسار جوجل subOrderDocs", async () => {
    order("G1", { accountGoogleSub: SUB });
    const rows = await subOrderDocs(SUB, { accountDateMs: amountsHidden ? null : Date.parse(ACCOUNT_DATE), amountsHidden, store: useStore });
    return { orders: rows };
  }],
  ["مسار جوجل subOrderRows", async () => {
    order("G1", { accountGoogleSub: SUB });
    const rows = await subOrderRows(SUB, { accountDateMs: amountsHidden ? null : Date.parse(ACCOUNT_DATE), amountsHidden, store: useStore });
    return { orders: rows };
  }],
  ["الطلبات المخفية", async () => ({ orders: await listHiddenOrders({ phone: PHONE, rawPhone: PHONE, amountsHidden, store: useStore }) })],
];

// كل حالة بظروفها الحقيقية، والحكم بيتحسب من نفس الدوال اللي الصفحة بتستخدمها.
const stateFixtures = [
  ["missing", () => {}],
  ["ambiguous", () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "dup@example.com"), { Email: "dup@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
  }],
  ["error", () => {}],
];

describe.each(stateFixtures)("حالة %s: مفيش مبلغ ولا عملة في أي مسار", (state, fixture) => {
  it("كل المسارات الخمسة بترجّع صفوفًا بلا total ولا currency", async () => {
    fixture();
    const useStore = state === "error" ? brokenCustomerStore() : store();
    const dateRead = await readAccountCreatedAtDetailed(PHONE, { store: useStore });
    const accountDate = await resolveAccountDateMs(PHONE, { accountCreatedAt: dateRead.value, store: useStore });
    expect(dateRead.state).toBe(state);
    const amountsHidden = accountDate.ms === null;
    expect(amountsHidden).toBe(true);
    for (const [label, run] of paths({ amountsHidden, store: useStore })) {
      const { orders } = await run();
      expect(orders.length, label).toBeGreaterThan(0);
      for (const row of orders) {
        expect(row.amountHidden, label).toBe(true);
        expect(row.total, label).toBeNull();
        expect(row.currency, label).toBe("");
        // الباقي معتّم زي ما هو.
        expect(row.masked === true || row.ref, label).toBeTruthy();
      }
      // بلا المعرّف: البصمة hex، وممكن تحتوي «8250» بالصدفة.
      const body = JSON.stringify(orders.map(({ id, ref, ...rest }) => rest));
      expect(body, label).not.toContain("8250");
      expect(body, label).not.toContain("EGP");
      expect(body, label).not.toContain("ج.م");
    }
  });
});

describe("الحالة المتحققة (ok): السلوك الحالي كما هو", () => {
  it("الطلب الأقدم من تاريخ الحساب لسه بيعرض إجماليه، والطلب الأحدث كامل", async () => {
    const { orders } = await listAccountOrders({
      phone: PHONE, rawPhone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE), store: store(),
    });
    const older = orders.find((row) => row.masked);
    const newer = orders.find((row) => !row.masked);
    expect(older).toMatchObject({ masked: true, total: 650, currency: "EGP", amountHidden: false, orderNumber: null, status: "" });
    expect(newer).toMatchObject({ masked: false, total: 8250, currency: "EGP", amountHidden: false, orderNumber: 1901 });
  });

  it("مسار جوجل المتحقق: صف معتّم بإجماليه وصف ظاهر بتفاصيله", async () => {
    order("G_OLD", { accountGoogleSub: SUB, "Created at": daysAgo(90), Total: 650 });
    order("G_NEW", { accountGoogleSub: SUB, "Created at": daysAgo(2), Total: 8250 });
    const rows = await subOrderDocs(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE), store: store() });
    expect(rows.find((row) => row.masked)).toMatchObject({ masked: true, total: 650, amountHidden: false });
    expect(rows.find((row) => !row.masked)).toMatchObject({ masked: false, total: 8250, amountHidden: false });
  });

  it("الطلبات المخفية في الحالة المتحققة بتحتفظ بإجماليها (سلوك القسم الحالي)", async () => {
    const rows = await listHiddenOrders({ phone: PHONE, rawPhone: PHONE, amountsHidden: false, store: store() });
    expect(rows[0]).toMatchObject({ total: 500, currency: "EGP", amountHidden: false });
  });
});

describe("مصدر التعتيم في الصفحة: نفس الحالة تمرّر للقراءات", () => {
  it("قائمة جوجل الخام (listGoogleOrders) مش بتتأثر — بتُستخدم قبل الربط بلا تاريخ حساب", async () => {
    order("G1", { accountGoogleSub: SUB });
    const rows = await listGoogleOrders(SUB, { store: store() });
    expect(rows[0].data.Total).toBe(8250);
  });
});

// ── العرض: «—» بدل الرقم لما المبلغ محجوب ──────────────────────────────────
describe("العرض في صفّ الطلب", () => {
  const render = async (order) => {
    const { default: OrderDetails } = await import("@/app/account/OrderDetails");
    return renderToStaticMarkup(React.createElement(OrderDetails, { order }));
  };

  it("صف بلا مبلغ بيعرض «—» ومفيش أي رقم ولا عملة", async () => {
    const html = await render({
      id: "masked-1", masked: true, amountHidden: true, total: null, currency: "",
      createdAtMs: Date.now(), orderNumber: null, status: "", items: [],
      subtotal: 0, shipping: 0, discount: 0, discountLabel: "",
    });
    expect(html).toContain("—");
    expect(html).not.toContain("ج.م");
  });

  it("صف بإجمالي (حالة متحققة) بيعرض المبلغ عادي", async () => {
    const html = await render({
      id: "masked-1", masked: true, amountHidden: false, total: 650, currency: "EGP",
      createdAtMs: Date.now(), orderNumber: null, status: "", items: [],
      subtotal: 0, shipping: 0, discount: 0, discountLabel: "",
    });
    expect(html).toContain("ج.م");
    expect(html).not.toContain("—");
  });
});
