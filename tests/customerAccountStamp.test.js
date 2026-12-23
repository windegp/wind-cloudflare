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
    async query(collection, { filters = [] } = {}) {
      const wanted = filters[0];
      const out = [];
      for (const [key, doc] of docs) {
        if (!key.startsWith(`${collection}/`)) continue;
        const id = key.slice(collection.length + 1);
        if (!wanted || String(doc.data[wanted.field] || "") === String(wanted.value)) out.push({ id, data: doc.data });
      }
      return out;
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
    expect(result).toEqual({ stamped: true, id: PHONE });
    const doc = store.docs.get(`Customers/${PHONE}`).data;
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
    expect(result).toEqual({ stamped: true, id: "islam@example.com" });
    expect(store.docs.get("Customers/islam@example.com").data.accountCreatedAt).toBe(new Date(NOW).toISOString());
    expect(store.docs.has(`Customers/${PHONE}`)).toBe(false);
  });

  it("إن كان التاريخ موجودًا على مستند الهاتف: لا كتابة ولا بحث", async () => {
    const store = memoryStore({ [`Customers/${PHONE}`]: { Phone: PHONE, accountCreatedAt: "2026-01-05T09:00:00.000Z" } });
    const spy = vi.spyOn(store, "query");
    const result = await stampAccountLogin({ phone: PHONE, now: NOW, store });
    expect(result).toEqual({ stamped: false, reason: "already_set" });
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
