// اختبارات قرار المستند الهدف: هاتف + إيميل مع بعض، والحالة الغامضة.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminDelete: vi.fn(async () => {}),
  firestoreAdminGet: vi.fn(async () => null),
  firestoreAdminSet: vi.fn(async () => {}),
}));

import {
  ACCOUNT_FIELDS,
  attachAccountFields,
  findCustomerDocuments,
  normalizeAccountPhone,
  resolveAccountTarget,
} from "@/lib/customerAccount";

function fakeStore(docs = {}, phoneRows = []) {
  const map = new Map(Object.entries(docs));
  return {
    map,
    async get(collection, id) {
      const row = map.get(`${collection}/${id}`);
      return row ? { data: structuredClone(row.data), version: row.version || "v1" } : null;
    },
    async query() {
      return phoneRows.map((id) => ({ id, data: {}, version: "v1" }));
    },
    async commit(writes) {
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        const existing = map.get(key);
        if (write.create && existing) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        map.set(key, {
          data: write.merge && existing ? { ...existing.data, ...structuredClone(write.data) } : structuredClone(write.data),
          version: "v2",
        });
      }
    },
  };
}

describe("normalizeAccountPhone", () => {
  it("accepts the common Egyptian forms and returns 01xxxxxxxxx", () => {
    expect(normalizeAccountPhone("01026628476")).toBe("01026628476");
    expect(normalizeAccountPhone("+20 102 662 8476")).toBe("01026628476");
    expect(normalizeAccountPhone("00201026628476")).toBe("01026628476");
    expect(normalizeAccountPhone("1026628476")).toBe("01026628476");
    expect(normalizeAccountPhone("٠١٠٢٦٦٢٨٤٧٦")).toBe("01026628476");
  });

  it("rejects landlines and junk", () => {
    expect(normalizeAccountPhone("0223456789")).toBe("");
    expect(normalizeAccountPhone("0102662847")).toBe("");
    expect(normalizeAccountPhone("")).toBe("");
    expect(normalizeAccountPhone(null)).toBe("");
  });
});

describe("resolveAccountTarget", () => {
  it("uses the single existing document", async () => {
    const store = fakeStore({ "Customers/01026628476": { data: { Phone: "01026628476" } } });
    expect(await resolveAccountTarget({ phone: "01026628476", store })).toEqual({ status: "existing", id: "01026628476" });
  });

  it("finds an email-keyed document through the phone field", async () => {
    const store = fakeStore(
      { "Customers/a@b.com": { data: { Phone: "01026628476", Email: "a@b.com" } } },
      ["a@b.com"],
    );
    expect(await resolveAccountTarget({ phone: "01026628476", store })).toEqual({ status: "existing", id: "a@b.com" });
  });

  it("reports ambiguity when the phone and the email point at different documents", async () => {
    const store = fakeStore({
      "Customers/01026628476": { data: { Phone: "01026628476" } },
      "Customers/old@b.com": { data: { Phone: "01026628476", Email: "old@b.com" } },
    });
    const result = await resolveAccountTarget({ phone: "01026628476", email: "old@b.com", store });
    expect(result.status).toBe("ambiguous");
    expect(result.ids.sort()).toEqual(["01026628476", "old@b.com"]);
  });

  it("creates a new key: email when present, else the phone", async () => {
    const empty = fakeStore();
    expect(await resolveAccountTarget({ phone: "01026628476", email: "new@b.com", store: empty }))
      .toEqual({ status: "new", id: "new@b.com" });
    expect(await resolveAccountTarget({ phone: "01026628476", store: fakeStore() }))
      .toEqual({ status: "new", id: "01026628476" });
  });

  it("is invalid without a usable phone or email", async () => {
    expect(await resolveAccountTarget({ phone: "123", store: fakeStore() })).toEqual({ status: "invalid" });
  });
});

describe("findCustomerDocuments", () => {
  it("dedupes ids coming from the doc key and the phone field", async () => {
    const store = fakeStore(
      { "Customers/01026628476": { data: {} } },
      ["01026628476"],
    );
    expect(await findCustomerDocuments({ phone: "01026628476", store })).toEqual(["01026628476"]);
  });
});

describe("attachAccountFields", () => {
  it("writes only the four account fields and keeps existing customer data", async () => {
    const store = fakeStore({ "Customers/a@b.com": { data: { Phone: "01026628476", "Total Orders": 3 } } });
    await attachAccountFields({
      id: "a@b.com",
      phone: "01026628476",
      marketingOptIn: { accepted: true, source: "account_login", text: "أوافق على رسائل العروض" },
      now: Date.parse("2026-12-21T12:00:00Z"),
      store,
    });
    const saved = store.map.get("Customers/a@b.com").data;
    expect(Object.keys(saved).sort()).toEqual([...ACCOUNT_FIELDS, "Total Orders", "Phone"].sort());
    expect(saved["Total Orders"]).toBe(3);
    expect(saved.accountPhone).toBe("01026628476");
    expect(saved.marketingOptIn).toMatchObject({ accepted: true, source: "account_login" });
    expect(saved.accountCreatedAt).toBe("2026-12-21T12:00:00.000Z");
  });

  it("does not overwrite the original creation time", async () => {
    const store = fakeStore({
      "Customers/a@b.com": { data: { accountCreatedAt: "2026-01-01T00:00:00.000Z" } },
    });
    await attachAccountFields({ id: "a@b.com", phone: "01026628476", now: Date.parse("2026-12-21T12:00:00Z"), store });
    expect(store.map.get("Customers/a@b.com").data.accountCreatedAt).toBe("2026-01-01T00:00:00.000Z");
  });
});
