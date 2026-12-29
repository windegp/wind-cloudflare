// المسودة المتروكة مش طلب: البحث ما يعرضهاش، وفتحها بالمعرّف بيعلّمها
// كمسودة، و«إجمالي الطلبات» بيتحسب من المستندات مش من عدّاد مخزَّن.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  query: vi.fn(),
  get: vi.fn(),
  firestoreAdminGet: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: { query: mocks.query, get: mocks.get },
  decodeOrderFields: (fields) => {
    const out = {};
    for (const [k, v] of Object.entries(fields || {})) out[k] = v?.stringValue ?? v?.integerValue ?? v?.booleanValue ?? null;
    return out;
  },
}));
vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminGet: mocks.firestoreAdminGet }));

import { GET as ordersGET } from "@/app/api/admin/orders/route";
import { GET as orderGET } from "@/app/api/admin/orders/[id]/route";
import { deriveOrderTotals, resetOrderTotalsMemo } from "@/lib/orderTotals";
import { bulkDeleteOrders } from "@/lib/adminWrites";

const AUTH = { ok: true, uid: "owner-1", role: "owner", status: 200 };

const draft = {
  id: "WIND-A-11111111-2222-3333-4444-555555555555",
  data: {
    Name: "WIND-A-11111111-2222-3333-4444-555555555555",
    Email: "same@example.com",
    Phone: "01000000000",
    "Financial Status": "abandoned",
    "Created at": "2026-12-28 12:00:00",
    data_source: "WIND_Web",
  },
};
const real = {
  id: "WIND-D-99999999-8888-7777-6666-555555555555",
  data: {
    Name: "#1042",
    "Order Number": 1042,
    Email: "same@example.com",
    Phone: "01000000000",
    "Financial Status": "Completed",
    Total: 450,
    "Created at": "2026-12-28 12:05:00",
    data_source: "WIND_Web",
  },
};

describe("بحث الطلبات بالإيميل/الهاتف", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset().mockResolvedValue(AUTH);
    mocks.query.mockReset().mockResolvedValue([real, draft]);
  });

  it("ما بيرجّعش المسودة المتروكة كطلب", async () => {
    const res = await ordersGET(new Request("https://windeg.com/api/admin/orders?email=same@example.com"));
    const body = await res.json();
    expect(body.orders.map((o) => o.id)).toEqual([real.id]);
  });

  it("includeDrafts=1 بيرجّعها لصفحة العملاء اللي محتاجة تمسحها", async () => {
    const res = await ordersGET(new Request("https://windeg.com/api/admin/orders?email=same@example.com&includeDrafts=1"));
    const body = await res.json();
    expect(body.orders.map((o) => o.id)).toEqual([real.id, draft.id]);
  });
});

describe("فتح طلب بالمعرّف", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset().mockResolvedValue(AUTH);
    mocks.firestoreAdminGet.mockReset();
  });

  it("المسودة بترجع معلَّمة isDraft", async () => {
    mocks.firestoreAdminGet.mockResolvedValue({
      fields: { "Financial Status": { stringValue: "abandoned" }, Email: { stringValue: "same@example.com" } },
      updateTime: "t1",
    });
    const res = await orderGET(new Request("https://windeg.com/api/admin/orders/x"), { params: Promise.resolve({ id: draft.id }) });
    const body = await res.json();
    expect(body.isDraft).toBe(true);
  });

  it("الطلب الحقيقي مش معلَّم كمسودة", async () => {
    mocks.firestoreAdminGet.mockResolvedValue({
      fields: { "Financial Status": { stringValue: "Completed" }, "Order Number": { integerValue: 1042 } },
      updateTime: "t2",
    });
    const res = await orderGET(new Request("https://windeg.com/api/admin/orders/x"), { params: Promise.resolve({ id: real.id }) });
    const body = await res.json();
    expect(body.isDraft).toBe(false);
  });
});

function pagingStore(docs) {
  return {
    async query(collection, { limit = 500, startAfter = null } = {}) {
      const sorted = [...docs].sort((a, b) => String(b.data["Created at"]).localeCompare(String(a.data["Created at"])));
      let start = 0;
      if (startAfter) start = sorted.findIndex((d) => d.id === startAfter.id) + 1;
      return sorted.slice(start, start + limit);
    },
    async get(collection, id) {
      const found = docs.find((d) => d.id === id);
      return found ? { id, data: found.data, version: 1 } : null;
    },
    async commit(writes) {
      for (const w of writes) {
        if (w.collection !== "Orders" || !w.delete) continue;
        const i = docs.findIndex((d) => d.id === w.id);
        if (i >= 0) docs.splice(i, 1);
      }
      return { ok: true };
    },
  };
}

describe("إجمالي الطلبات المحسوب من المستندات", () => {
  beforeEach(() => { resetOrderTotalsMemo(); });
  it("بيستثني المسودة والمحذوف والتجريبي والمعلّق، ويجمع الإجمالي", async () => {
    const store = pagingStore([
      { id: real.id, data: real.data },
      { id: draft.id, data: draft.data },
      { id: "WIND-D-del", data: { "Financial Status": "deleted", Total: 900, "Created at": "2026-12-27 10:00:00" } },
      { id: "WIND-D-test", data: { "Financial Status": "Completed", isTest: true, Total: 100, "Created at": "2026-12-27 09:00:00" } },
      { id: "WIND-D-pend", data: { "Financial Status": "pending_payment", Total: 50, "Created at": "2026-12-27 08:00:00" } },
      { id: "WIND-D-2", data: { Name: "#1043", "Financial Status": "Completed", Total: 550, "Created at": "2026-12-26 08:00:00" } },
      // مسودة محوَّلة لنفس الطلب الحقيقي: مستند تاني، مش طلب تاني.
      { id: "WIND-A-conv", data: { Name: "WIND-A-conv", "Financial Status": "converted", Total: 450, "Created at": "2026-12-28 12:05:00" } },
    ]);
    const totals = await deriveOrderTotals({ store });
    expect(totals.orders).toBe(2);
    expect(totals.sales).toBe(1000);
  });

  it("الحذف الفردي والحذف الجماعي بيسيبوا الإجمالي المحسوب صح", async () => {
    const docs = [
      { id: real.id, data: real.data },
      { id: "WIND-D-2", data: { Name: "#1043", "Financial Status": "Completed", Total: 550, "Created at": "2026-12-26 08:00:00" } },
      { id: draft.id, data: draft.data },
    ];
    const store = pagingStore(docs);
    expect((await deriveOrderTotals({ store })).orders).toBe(2);

    // حذف فردي = نفس مسار bulk-delete بمعرّف واحد.
    await bulkDeleteOrders({ store, ids: [real.id] });
    resetOrderTotalsMemo();
    const afterSingle = await deriveOrderTotals({ store });
    expect(afterSingle.orders).toBe(1);
    expect(afterSingle.sales).toBe(550);

    // حذف جماعي.
    await bulkDeleteOrders({ store, ids: ["WIND-D-2"] });
    resetOrderTotalsMemo();
    const afterBulk = await deriveOrderTotals({ store });
    expect(afterBulk.orders).toBe(0);
    expect(afterBulk.sales).toBe(0);
  });
});

describe("قواعد العدّ المشتركة", () => {
  it("isCountedOrder بيرفض المسودة المحوَّلة والمتروكة والمحذوفة والتجريبية", async () => {
    const { isCountedOrder } = await import("@/lib/liveStats");
    expect(isCountedOrder({ "Financial Status": "Completed", Total: 100 })).toBe(true);
    expect(isCountedOrder({ "Financial Status": "converted" })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "abandoned" })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "deleted" })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "Completed", isTest: true })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "Completed", Name: "WIND-A-123" })).toBe(false);
  });
});
