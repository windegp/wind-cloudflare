// ختم accountCreatedAt عند الدخول: لا يُنشئ مستندًا، لا يدمج مستندين،
// ولا يكتب فوق تاريخ موجود.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { stampAccountLogin } from "@/lib/customerAccount";

const PHONE = "01026628476";
const NOW = Date.parse("2026-12-23T04:00:00Z");

function memoryStore(seed = {}) {
  const docs = new Map(Object.entries(seed).map(([key, value]) => [key, { data: { ...value }, version: "v1" }]));
  const commits = [];
  return {
    docs,
    commits,
    async get(collection, id) {
      const doc = docs.get(`${collection}/${id}`);
      return doc ? { id, data: doc.data, version: doc.version } : null;
    },
    async getData(collection, id) {
      return docs.get(`${collection}/${id}`)?.data || null;
    },
    async query(collection, { filters = [], orderBy, limit } = {}) {
      const wanted = filters[0];
      const out = [];
      for (const [key, doc] of docs) {
        if (!key.startsWith(`${collection}/`)) continue;
        const id = key.slice(collection.length + 1);
        if (!wanted || String(doc.data[wanted.field] || "") === String(wanted.value)) out.push({ id, data: doc.data });
      }
      if (orderBy) {
        const direction = orderBy.direction === "DESCENDING" ? -1 : 1;
        out.sort((a, b) => direction * String(a.data[orderBy.field] || "").localeCompare(String(b.data[orderBy.field] || "")));
      }
      return Number.isInteger(limit) ? out.slice(0, limit) : out;
    },
    async commit(writes) {
      commits.push(...writes);
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        docs.set(key, { data: { ...(docs.get(key)?.data || {}), ...write.data }, version: "v2" });
      }
      return {};
    },
  };
}

describe("stampAccountLogin", () => {
  it("يختم التاريخ على مستند موجود بالهاتف، ويضبط accountPhone وlastLoginAt", async () => {
    const store = memoryStore({ [`Customers/${PHONE}`]: { Phone: PHONE } });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toMatchObject({ stamped: true, id: PHONE });
    const doc = store.docs.get(`Customers/${PHONE}`).data;
    // بلا طلبات: تاريخ الحساب = لحظة الدخول.
    expect(doc.accountCreatedAt).toBe(new Date(NOW).toISOString());
    expect(doc.accountPhone).toBe(PHONE);
    expect(doc.lastLoginAt).toBe(new Date(NOW).toISOString());
  });

  it("لا يكتب فوق تاريخ موجود", async () => {
    const store = memoryStore({ [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: "2026-01-05T09:00:00.000Z" } });
    await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(store.docs.get(`Customers/${PHONE}`).data.accountCreatedAt).toBe("2026-01-05T09:00:00.000Z");
  });

  it("يجد المستند المسجَّل بالإيميل عبر حقل Phone ويختم عليه", async () => {
    const store = memoryStore({ "Customers/islam@example.com": { Phone: PHONE, "First Name": "إسلام" } });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toMatchObject({ stamped: true, id: "islam@example.com" });
    expect(store.docs.get("Customers/islam@example.com").data.accountCreatedAt).toBe(new Date(NOW).toISOString());
    expect(store.docs.has(`Customers/${PHONE}`)).toBe(false);
  });

  it("تاريخ مخزَّن: لا كتابة ولا استعلام طلبات إطلاقًا", async () => {
    const store = memoryStore({ [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: "2026-12-23T07:55:40.000Z" } });
    const spy = vi.spyOn(store, "query");
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "already_set" });
    // لا قراءة لطلبات: التاريخ المخزَّن لا يُحرَّك للخلف أبدًا.
    expect(spy).not.toHaveBeenCalled();
    expect(store.commits).toEqual([]);
  });

  it("لا ينشئ مستندًا إن لم يوجد عميل", async () => {
    const store = memoryStore({});
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "no_customer_document" });
    expect(store.commits).toEqual([]);
  });

  it("لا يدمج ولا يكتب إن وُجد أكثر من مستند", async () => {
    const store = memoryStore({
      [`Customers/${PHONE}`]: { Phone: PHONE },
      "Customers/islam@example.com": { Phone: PHONE },
    });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "ambiguous_customer_documents" });
    expect(store.commits).toEqual([]);
  });

  it("رقم غير صالح لا يكتب شيئًا", async () => {
    const store = memoryStore({});
    const result = await stampAccountLogin({ phone: "12345", now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "invalid_phone" });
    expect(store.commits).toEqual([]);
  });
});

describe("الختم بلا تاريخ: لحظة الدخول فقط", () => {
  const oldest = "2026-03-04 10:00:00";
  const newer = "2026-12-21 09:00:00";

  it("حساب له طلبات: يُختم بلحظة الدخول، ولا يُقرأ سجل الطلبات إطلاقًا", async () => {
    const store = memoryStore({
      [`Customers/${PHONE}`]: { Phone: PHONE },
      "Orders/A": { Phone: PHONE, "Created at": newer },
      "Orders/B": { Phone: PHONE, "Created at": oldest },
    });
    const query = vi.spyOn(store, "query");
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result.accountCreatedAtMs).toBe(NOW);
    const doc = store.docs.get(`Customers/${PHONE}`).data;
    expect(doc.accountCreatedAt).toBe(new Date(NOW).toISOString());
    expect(doc.lastLoginAt).toBe(new Date(NOW).toISOString());
    // ولا استعلام واحد على مجموعة الطلبات: التاريخ لا يُشتق منها.
    expect(query.mock.calls.filter(([collection]) => collection === "Orders")).toEqual([]);
  });

  it("حساب بلا طلبات: يُختم بلحظة الدخول", async () => {
    const store = memoryStore({ [`Customers/${PHONE}`]: { Phone: PHONE } });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result.accountCreatedAtMs).toBe(NOW);
    expect(store.docs.get(`Customers/${PHONE}`).data.accountCreatedAt).toBe(new Date(NOW).toISOString());
  });

  it("حساب مختموم مسبقًا بتاريخ صحيح لا يُكتب عليه", async () => {
    const store = memoryStore({ [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: "2026-01-05T09:00:00.000Z" } });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result.reason).toBe("already_set");
    expect(store.commits).toEqual([]);
  });

  it("طلب سبق الحساب يبقى معتَّمًا بعد الختم", async () => {
    const { listAccountOrders } = await import("@/lib/accountOrders");
    // كل التواريخ داخل نافذة الستة أشهر: ٢٠٢٦-٠٧-٠٥ أقدم من ٢٠٢٦-٠٩-٠١ أقدم من ٢٠٢٦-١٢-٢١.
    const store = memoryStore({
      [`Customers/${PHONE}`]: { Phone: PHONE },
      "Orders/B": { Phone: PHONE, "Created at": "2026-07-05 10:00:00", "Order Number": 1700, "Financial Status": "paid", Total: 900, Currency: "EGP" },
      "Orders/A": { Phone: PHONE, "Created at": newer, "Order Number": 1862, "Financial Status": "pending", Total: 1340, Currency: "EGP" },
    });
    // بتاريخ حساب لاحق للطلب القديم: الطلب القديم معتَّم (بلا رقم ولا حالة).
    const before = await listAccountOrders({
      phone: PHONE, accountCreatedAt: new Date(Date.parse("2026-09-01T00:00:00")).toISOString(), now: NOW, store,
    });
    expect(before.orders.filter((order) => order.masked)).toHaveLength(1);
    expect(before.orders.find((order) => !order.masked).id).toBe("A");

    // الختم لا يستنتج تاريخًا من الطلبات: الطلبات كلها أقدم من لحظة الدخول،
    // فتبقى معتَّمة بعد الختم كما كانت قبله.
    await stampAccountLogin({ phone: PHONE, now: NOW, store });
    const stamped = store.docs.get(`Customers/${PHONE}`).data.accountCreatedAt;
    expect(stamped).toBe(new Date(NOW).toISOString());
    const after = await listAccountOrders({ phone: PHONE, accountCreatedAt: stamped, now: NOW, store });
    expect(after.orders).toHaveLength(2);
    expect(after.orders.every((order) => order.masked === true)).toBe(true);
    expect(after.orders.every((order) => order.orderNumber === null)).toBe(true);
    // معرّفات العرض بصمات: معرّف المستند مفتاح تتبع.
    expect(after.orders.every((order) => /^masked-/.test(order.id))).toBe(true);
  });
});

describe("تاريخ مخزَّن: نهائي ولا يُحرَّك", () => {
  it("تاريخ مخزَّن أحدث من أقدم طلب: لا يُصحَّح للخلف (الإخفاء يبقى قائمًا)", async () => {
    const store = memoryStore({
      [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: "2026-12-23T07:55:40.000Z" },
      "Orders/OLD": { Phone: PHONE, "Created at": "2026-12-22 18:30:00" },
    });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "already_set" });
    // التاريخ كما هو: الطلب الأقدم يبقى مخفيًا.
    expect(store.docs.get(`Customers/${PHONE}`).data.accountCreatedAt).toBe("2026-12-23T07:55:40.000Z");
    expect(store.commits).toHaveLength(0);
  });

  it("تاريخ مخزَّن أقدم من كل الطلبات: لا يُلمس", async () => {
    const store = memoryStore({
      [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: "2026-01-01T00:00:00.000Z" },
      "Orders/NEW": { Phone: PHONE, "Created at": "2026-12-22 18:30:00" },
    });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "already_set" });
    expect(store.docs.get(`Customers/${PHONE}`).data.accountCreatedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(store.commits).toEqual([]);
  });

  it("تاريخ مخزَّن يساوي أقدم طلب بالضبط: لا يُلمس", async () => {
    const oldest = Date.parse("2026-12-22T18:30:00");
    const store = memoryStore({
      [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: new Date(oldest).toISOString() },
      "Orders/SAME": { Phone: PHONE, "Created at": "2026-12-22 18:30:00" },
    });
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result.reason).toBe("already_set");
    expect(store.commits).toEqual([]);
  });

  it("مستند مفتاحه إيميل بتاريخ مخزَّن: لا يُصحَّح للخلف ولا يُكتب", async () => {
    const store = memoryStore({
      "Customers/islam@example.com": { Phone: PHONE, accountCreatedAt: "2026-12-23T07:55:40.000Z" },
      "Orders/OLD": { Phone: PHONE, "Created at": "2026-12-22 18:30:00" },
    });
    const query = vi.spyOn(store, "query");
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "already_set" });
    expect(store.docs.get("Customers/islam@example.com").data.accountCreatedAt).toBe("2026-12-23T07:55:40.000Z");
    expect(query.mock.calls.filter(([collection]) => collection === "Orders")).toEqual([]);
    expect(store.commits).toEqual([]);
  });
});
