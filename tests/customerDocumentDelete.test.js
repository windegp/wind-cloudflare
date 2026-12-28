// حذف مستند عميل واحد: المنطقية نفسها (بلا شبكة، بمخزن وهمي).
// القاعدة اللي بيحرسها الملف: مستند `Customers` وحده بيتحذف، والطلب لازم
// يسمّي العميل بمعرّف مطابق، والمستند لازم يكون وحيدًا.
import { describe, expect, it } from "vitest";
import {
  CustomerDeleteError,
  deleteCustomerDocument,
  identifierKind,
  identifierMatchesCustomer,
  phoneKey,
} from "@/lib/customerDocumentDelete";
import { AUDIT_COLLECTION } from "@/lib/adminWrites";

const EMAIL = "windegp@gmail.com";
const PHONE = "01055351494";

function memoryStore(docs = {}) {
  const map = new Map(Object.entries(docs));
  const writes = [];
  return {
    map,
    writes,
    get: async (collection, id) => {
      const key = `${collection}/${id}`;
      return map.has(key) ? { data: map.get(key), version: "v1" } : null;
    },
    query: async (collection, { filters = [], limit = 20 } = {}) => {
      const [filter] = filters;
      return [...map.entries()]
        .filter(([key]) => key.startsWith(`${collection}/`))
        .filter(([, data]) => !filter || data?.[filter.field] === filter.value)
        .slice(0, limit)
        .map(([key, data]) => ({ id: key.slice(collection.length + 1), data }));
    },
    commit: async (batch) => {
      writes.push(...batch);
      for (const write of batch) {
        const key = `${write.collection}/${write.id}`;
        if (write.delete) map.delete(key);
        else if (write.data) map.set(key, { ...(map.get(key) || {}), ...write.data });
      }
    },
  };
}

function seeded() {
  return memoryStore({
    [`Customers/${EMAIL}`]: {
      Email: EMAIL, Phone: PHONE, "First Name": "Islam", "Last Name": "A",
      "Total Orders": 3, "Total Spent": 2400, data_source: "WIND_Web",
    },
    [`Customers/other@x.com`]: { Email: "other@x.com", Phone: "01111111111", "Total Orders": 1 },
    "Orders/WIND-D-1": { Email: EMAIL, Phone: PHONE, Total: 700, "Financial Status": "pending" },
    "Orders/WIND-D-2": { Email: EMAIL, Phone: PHONE, Total: 800, "Financial Status": "paid" },
    "settings/siteSettings": { counters: { orders: 40, sales: 20000, customers: 12 } },
  });
}

const actor = { uid: "owner-uid", role: "owner" };

describe("phoneKey / identifierKind", () => {
  it("treats the same number written differently as one key", () => {
    expect(phoneKey("01055351494")).toBe("1055351494");
    expect(phoneKey("+201055351494")).toBe("1055351494");
    expect(phoneKey("00201055351494")).toBe("1055351494");
    expect(phoneKey("1055351494")).toBe("1055351494");
  });

  it("classifies what the admin typed", () => {
    expect(identifierKind("a@b.com")).toBe("email");
    expect(identifierKind("+20 105 535 1494")).toBe("phone");
    expect(identifierKind("01055351494")).toBe("phone");
    expect(identifierKind("")).toBe("");
  });
});

describe("identifierMatchesCustomer", () => {
  const customer = { Email: "WindEGP@gmail.com", Phone: "+201055351494" };

  it("matches the email regardless of case", () => {
    expect(identifierMatchesCustomer(EMAIL, customer, "WINDEGP@GMAIL.COM")).toBe(true);
    expect(identifierMatchesCustomer(EMAIL, customer, "windegp@gmail.com")).toBe(true);
  });

  it("matches the phone written any way", () => {
    expect(identifierMatchesCustomer("some-id", customer, PHONE)).toBe(true);
    expect(identifierMatchesCustomer("some-id", customer, "00201055351494")).toBe(true);
  });

  it("matches the document id when the admin types it", () => {
    expect(identifierMatchesCustomer(EMAIL, customer, EMAIL)).toBe(true);
  });

  it("refuses another customer's email or phone", () => {
    expect(identifierMatchesCustomer(EMAIL, customer, "other@x.com")).toBe(false);
    expect(identifierMatchesCustomer(EMAIL, customer, "01111111111")).toBe(false);
    expect(identifierMatchesCustomer(EMAIL, customer, "")).toBe(false);
  });
});

describe("deleteCustomerDocument", () => {
  it("deletes only the customer document and leaves orders, counters and other customers alone", async () => {
    const store = seeded();
    const result = await deleteCustomerDocument({
      store, customerId: EMAIL, identifier: EMAIL, actor, now: 1766900000000,
    });

    expect(result.customerId).toBe(EMAIL);
    expect(result.ordersOnDocument).toBe(3);
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(false);
    // الطلبات والإحصائيات والعميل التاني زي ما هم
    expect(store.map.has("Orders/WIND-D-1")).toBe(true);
    expect(store.map.has("Orders/WIND-D-2")).toBe(true);
    expect(store.map.get("settings/siteSettings").counters).toEqual({ orders: 40, sales: 20000, customers: 12 });
    expect(store.map.has("Customers/other@x.com")).toBe(true);

    // مفيش أي كتابة على كولكشن غير Customers (حذف) وWindAdminAudit (تدقيق)
    const touched = new Set(store.writes.map((w) => w.collection));
    expect([...touched].sort()).toEqual([AUDIT_COLLECTION, "Customers"].sort());
    expect(store.writes.filter((w) => w.delete).map((w) => w.id)).toEqual([EMAIL]);
  });

  it("writes one audit row with who deleted what, when, and the identifier used", async () => {
    const store = seeded();
    const result = await deleteCustomerDocument({
      store, customerId: EMAIL, identifier: PHONE, actor, now: 1766900000000, auditId: "audit-1",
    });

    const audit = store.writes.find((w) => w.collection === AUDIT_COLLECTION);
    expect(audit.id).toBe("audit-1");
    expect(audit.data).toMatchObject({
      action: "customer_delete",
      customerId: EMAIL,
      identifier: PHONE,
      identifierType: "phone",
      ordersOnDocument: 3,
      adminUid: "owner-uid",
      adminRole: "owner",
      atMs: 1766900000000,
    });
    expect(typeof audit.data.at).toBe("string");
    expect(result.auditId).toBe("audit-1");
  });

  it("refuses when the request does not name the customer", async () => {
    const store = seeded();
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: "", actor }),
    ).rejects.toMatchObject({ code: "identifier_required", status: 400 });
    expect(store.writes).toEqual([]);
  });

  it("refuses an identifier that belongs to someone else", async () => {
    const store = seeded();
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: "01111111111", actor }),
    ).rejects.toMatchObject({ code: "identifier_mismatch", status: 409 });
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(true);
    expect(store.writes).toEqual([]);
  });

  it("answers 404 for a document that does not exist", async () => {
    const store = seeded();
    await expect(
      deleteCustomerDocument({ store, customerId: "ghost@x.com", identifier: "ghost@x.com", actor }),
    ).rejects.toMatchObject({ code: "customer_not_found", status: 404 });
    expect(store.writes).toEqual([]);
  });

  it("refuses a wildcard or an oversized id", async () => {
    const store = seeded();
    await expect(
      deleteCustomerDocument({ store, customerId: "*", identifier: "*", actor }),
    ).rejects.toMatchObject({ code: "invalid_customer_id", status: 400 });
    await expect(
      deleteCustomerDocument({ store, customerId: "a@x.com", identifier: "%@x.com", actor }),
    ).rejects.toMatchObject({ code: "invalid_identifier", status: 400 });
    expect(store.writes).toEqual([]);
  });

  it("refuses when the same email resolves to a second customer document", async () => {
    const store = seeded();
    store.map.set("Customers/second-doc", { Email: EMAIL, "Total Orders": 0 });
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor }),
    ).rejects.toMatchObject({ code: "ambiguous_customer_documents", status: 409 });
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(true);
    expect(store.writes).toEqual([]);
  });

  it("catches a duplicate even when the target document has no Email field", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Phone: PHONE, "Total Orders": 1 },
      "Customers/second-doc": { Email: EMAIL, "Total Orders": 0 },
    });
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor }),
    ).rejects.toMatchObject({ code: "ambiguous_customer_documents", status: 409 });
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(true);
    expect(store.writes).toEqual([]);
  });

  it("fails closed when the duplicate check cannot be read", async () => {
    const store = seeded();
    store.query = async () => { throw new Error("store down"); };
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor }),
    ).rejects.toMatchObject({ code: "duplicate_check_failed", status: 503 });
    expect(store.writes).toEqual([]);
  });

  it("keeps the error type checkable", async () => {
    const store = seeded();
    const error = await deleteCustomerDocument({ store, customerId: "", identifier: "", actor }).catch((e) => e);
    expect(error).toBeInstanceOf(CustomerDeleteError);
  });
});
