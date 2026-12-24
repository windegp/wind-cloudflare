// عميل عمل طلبًا ثم حُذف الطلب: يجب أن يصبح ملفه قابلًا للحذف.
import { describe, expect, it } from "vitest";
import { bulkDeleteOrders, deleteCustomers } from "@/lib/adminWrites";
import { CUSTOMER_EFFECTS } from "@/lib/checkoutCustomerEffects";
import { checkoutFingerprint } from "@/lib/durableCheckout";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
const EMAIL = "a+test@b.com";

async function memoryStore({ counted = true, orders = 1 } = {}) {
  const docs = new Map(Object.entries({
    [`Orders/${ORDER}`]: { Email: EMAIL, Total: 500, "Financial Status": "pending" },
    "Orders/WIND-A-1": { Email: EMAIL, Total: 500, "Financial Status": "converted" },
    [`Customers/${EMAIL}`]: { Email: EMAIL, "Total Orders": orders, "Total Spent": 500 * orders },
  }));
  if (counted) docs.set(`${CUSTOMER_EFFECTS}/${await checkoutFingerprint({ orderId: ORDER, effect: "customer_counters_v1" })}`, {});
  const writes = [];
  return {
    docs, writes,
    get: async (c, id) => (docs.has(`${c}/${id}`) ? { data: docs.get(`${c}/${id}`) } : null),
    query: async (_c, { filters: [f] }) => [...docs]
      .filter(([key, data]) => key.startsWith("Orders/") && data[f.field] === f.value)
      .map(([key, data]) => ({ id: key.slice(7), data })),
    commit: async (batch) => {
      writes.push(...batch);
      for (const w of batch) {
        const key = `${w.collection}/${w.id}`;
        if (w.delete) docs.delete(key);
        else if (w.data) docs.set(key, { ...docs.get(key), ...w.data });
      }
    },
  };
}

describe("حذف عميل بعد حذف طلبه", () => {
  it("يُخصم العدّاد ثم يُحذف العميل ومسودته المحوّلة", async () => {
    const store = await memoryStore();
    await bulkDeleteOrders({ store, ids: [ORDER] });
    expect(store.docs.get(`Customers/${EMAIL}`)).toMatchObject({ "Total Orders": 0, "Total Spent": 0 });
    const result = await deleteCustomers({ store, ids: [EMAIL] });
    expect(result.deletedIds).toEqual([EMAIL]);
    expect(store.docs.has("Orders/WIND-A-1")).toBe(false);
  });

  it("طلب حقيقي باقٍ يمنع الحذف", async () => {
    const store = await memoryStore();
    expect((await deleteCustomers({ store, ids: [EMAIL] })).skipped).toEqual([{ id: EMAIL, reason: "has_orders" }]);
  });

  it("طلب لم يدخل العدّادات لا يُخصم", async () => {
    const store = await memoryStore({ counted: false, orders: 2 });
    await bulkDeleteOrders({ store, ids: [ORDER] });
    expect(store.docs.get(`Customers/${EMAIL}`)["Total Orders"]).toBe(2);
    expect(store.writes.some((w) => w.collection === "settings")).toBe(false);
  });
});
