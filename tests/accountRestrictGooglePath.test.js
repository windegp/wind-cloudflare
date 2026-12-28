// مسار Google المرتبط: الطلب الأقدم من تاريخ إنشاء حساب الهاتف يظهر معتّمًا
// (تاريخ وإجمالي فقط)، والأحدث يظهر بتفاصيله، والصف المعتّم ما بيمرّرش للمتصفح
// رقم الطلب ولا الحالة ولا المنتجات ولا معرّف مستند Firestore.
import { beforeEach, describe, expect, it } from "vitest";
import { subOrderDocs, subOrderRows } from "@/lib/accountOrders";

const SUB = "1234567890";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_MS = Date.now() - 60 * DAY;
const key = (collection, id) => `${collection}/${id}`;

let docs;
const makeStore = () => ({
  get: async (collection, id) => (docs.has(key(collection, id)) ? { id, data: structuredClone(docs.get(key(collection, id))), version: "v1" } : null),
  query: async (collection, options = {}) => {
    const filter = options.filters?.[0];
    return [...docs.entries()]
      .filter(([k]) => k.startsWith(`${collection}/`))
      .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data) }))
      .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
      .slice(options.offset || 0)
      .slice(0, options.limit || 50);
  },
});

// معرّف المستند هنا بيحمل رقم الطلب — وهو اللي ما ينفعش يوصل للمتصفح في صف معتّم.
const orderDoc = (id, fields) => docs.set(key("Orders", id), {
  accountGoogleSub: SUB,
  "Financial Status": "paid",
  Total: 800,
  Currency: "EGP",
  lineItems: [{ productTitle: "قميص كتان", quantity: 1, price: 800 }],
  ...fields,
});

beforeEach(() => { docs = new Map(); });

describe("مسار Google المرتبط: التعتيم بالتاريخ", () => {
  it("الأقدم من إنشاء حساب الهاتف معتّم، والأحدث بتفاصيله", async () => {
    orderDoc("WIND-1862", { "Created at": daysAgo(90), "Order Number": 1862 });
    orderDoc("WIND-1902", { "Created at": daysAgo(10), "Order Number": 1902 });
    const rows = await subOrderDocs(SUB, { accountDateMs: ACCOUNT_MS, store: makeStore() });
    expect(rows).toHaveLength(2);
    const older = rows.find((row) => row.createdAtMs < ACCOUNT_MS);
    const newer = rows.find((row) => row.createdAtMs > ACCOUNT_MS);
    expect(older).toMatchObject({ masked: true, total: 800, currency: "EGP" });
    expect(newer).toMatchObject({ masked: false, total: 800 });
    expect(newer.data["Order Number"]).toBe(1902);
  });

  it("الصف المعتّم ما بيحملش رقم الطلب ولا الحالة ولا المنتجات ولا معرّف المستند", async () => {
    orderDoc("WIND-1862", { "Created at": daysAgo(90), "Order Number": 1862 });
    const [row] = await subOrderDocs(SUB, { accountDateMs: ACCOUNT_MS, store: makeStore() });
    expect(row.masked).toBe(true);
    expect(Object.keys(row).sort()).toEqual(["amountHidden", "createdAtLabel", "createdAtMs", "currency", "id", "masked", "total"]);
    expect(row.id).not.toBe("WIND-1862");
    expect(row.id.startsWith("masked-")).toBe(true);
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("1862");
    expect(serialized).not.toContain("قميص");
    expect(serialized).not.toContain("paid");
    expect(serialized).not.toContain("WIND-");
  });

  it("نفس القاعدة في صفوف العرض: بلا رقم ولا حالة ولا منتجات للصف المعتّم", async () => {
    orderDoc("WIND-1862", { "Created at": daysAgo(90), "Order Number": 1862 });
    const [row] = await subOrderRows(SUB, { accountDateMs: ACCOUNT_MS, store: makeStore() });
    expect(row).toMatchObject({ masked: true, orderNumber: null, status: "", items: [] });
    expect(JSON.stringify(row)).not.toContain("1862");
  });

  it("بلا تاريخ حساب معروف: كل صفوف جوجل معتّمة (فشل مغلق)", async () => {
    orderDoc("WIND-1902", { "Created at": daysAgo(10), "Order Number": 1902 });
    const [row] = await subOrderDocs(SUB, { accountDateMs: null, store: makeStore() });
    expect(row).toMatchObject({ masked: true });
    expect(JSON.stringify(row)).not.toContain("1902");
  });
});
