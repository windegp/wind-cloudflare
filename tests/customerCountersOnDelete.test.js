// حذف الطلبات لازم يظبط عدّادات العميل، وإلا عميل اتمسحت طلباته يفضل محسوب
// عميل عائد فما ياخدش كود أول طلب (checkFirstOrder بيقرا Total Orders).
import { describe, expect, it, vi } from "vitest";
import { bulkDeleteOrders } from "@/lib/adminWrites";

function memory(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const writes = [];
  return {
    docs, writes,
    get: async (c, id) => (docs.has(`${c}/${id}`) ? { data: docs.get(`${c}/${id}`), version: 1 } : null),
    query: vi.fn(async (c, { filters }) => [...docs]
      .filter(([k, d]) => k.startsWith(`${c}/`) && filters.every((f) => d?.[f.field] === f.value))
      .map(([k, data]) => ({ id: k.slice(c.length + 1), data }))),
    commit: async (list) => {
      for (const w of list) {
        writes.push(w);
        if (w.delete) docs.delete(`${w.collection}/${w.id}`);
        else docs.set(`${w.collection}/${w.id}`, { ...(w.merge ? docs.get(`${w.collection}/${w.id}`) : {}), ...w.data });
      }
    },
  };
}

const LEGACY = "WIND-1750000000000-ab12";

describe("عدّادات العميل عند حذف الطلبات", () => {
  it("آخر طلب بيتحذف: العدّادات بترجع صفر حتى لو الطلب قديم بلا سجل عدّاد", async () => {
    const store = memory({
      [`Orders/${LEGACY}`]: { Email: "new@x.com", Total: 1320, "Financial Status": "pending", "Created at": "2026-12-29 11:57:05" },
      "Customers/new@x.com": { Email: "new@x.com", "Total Orders": 3, "Total Spent": 4000 },
    });
    const result = await bulkDeleteOrders({ store, ids: [LEGACY] });
    expect(result.deleted).toBe(1);
    const card = store.docs.get("Customers/new@x.com");
    expect(card["Total Orders"]).toBe(0);
    expect(card["Total Spent"]).toBe(0);
  });

  it("فيه طلبات باقية وطلبات قديمة: ما بنخمّنش عدّاداته", async () => {
    const store = memory({
      [`Orders/${LEGACY}`]: { Email: "old@x.com", Total: 500, "Financial Status": "pending" },
      "Orders/WIND-1750000000001-cd34": { Email: "old@x.com", Total: 700, "Financial Status": "pending" },
      "Customers/old@x.com": { Email: "old@x.com", "Total Orders": 2, "Total Spent": 1200 },
    });
    await bulkDeleteOrders({ store, ids: [LEGACY] });
    const card = store.docs.get("Customers/old@x.com");
    expect(card["Total Orders"]).toBe(2);
    expect(card["Total Spent"]).toBe(1200);
  });

  it("التكلفة محدودة: استعلام واحد لكل عميل متأثر", async () => {
    const store = memory({
      [`Orders/${LEGACY}`]: { Email: "a@x.com", Total: 100, "Financial Status": "pending" },
      "Orders/WIND-1750000000002-ef56": { Email: "a@x.com", Total: 200, "Financial Status": "pending" },
      "Customers/a@x.com": { Email: "a@x.com", "Total Orders": 2, "Total Spent": 300 },
    });
    await bulkDeleteOrders({ store, ids: [LEGACY] });
    expect(store.query).toHaveBeenCalledTimes(1);
    expect(store.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Email", op: "EQUAL", value: "a@x.com" }], limit: 2,
    });
  });
});
