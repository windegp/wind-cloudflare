// حذف مستند عميل واحد: المنطقية نفسها (بلا شبكة، بمخزن وهمي).
// القاعدة اللي بيحرسها الملف: مستند `Customers` وحده بيتحذف، والطلب لازم
// يسمّي العميل بمعرّف مطابق، ومفيش مستند تاني لنفس العميل — بأي شكل من
// الأشكال اللي المطابق بيعتبرها نفس الهوية.
import { describe, expect, it } from "vitest";
import {
  CustomerDeleteError,
  deleteCustomerDocument,
  identifierKind,
  identifierMatchesCustomer,
  identitySets,
  phoneKey,
} from "@/lib/customerDocumentDelete";
import { AUDIT_COLLECTION } from "@/lib/adminWrites";

const EMAIL = "windegp@gmail.com";
const PHONE = "01055351494";

/**
 * مخزن وهمي بنفس واجهة `adminWriteStore`: get / query / listAll / commit.
 * `listAll` بيرجّع كل المستندات، و`truncated` بيتحدد يدويًا لاختبار السقف.
 */
function memoryStore(docs = {}, { truncated = false } = {}) {
  const map = new Map(Object.entries(docs));
  const writes = [];
  const state = { truncated };
  return {
    map,
    writes,
    state,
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
    listAll: async (collection) => ({
      documents: [...map.entries()]
        .filter(([key]) => key.startsWith(`${collection}/`))
        .map(([key, data]) => ({ id: key.slice(collection.length + 1), data })),
      truncated: state.truncated,
    }),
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
    "Customers/other@x.com": { Email: "other@x.com", Phone: "01111111111", "Total Orders": 1 },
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

describe("identitySets", () => {
  it("collects every form the code stores for one customer", () => {
    const sets = identitySets("01055351494", { email: "WindEGP@Gmail.com", phone: "+201055351494" });
    expect([...sets.emails]).toEqual(["windegp@gmail.com"]);
    expect([...sets.phones]).toContain("1055351494");
  });

  it("takes the document id as an email or a phone when it is one", () => {
    expect([...identitySets("a@b.com", {}).emails]).toEqual(["a@b.com"]);
    expect([...identitySets("01055351494", {}).phones]).toEqual(["1055351494"]);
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

  it("deletes with the version it read, so a changed document cannot be deleted blind", async () => {
    const store = seeded();
    await deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor });
    const deletion = store.writes.find((w) => w.delete);
    expect(deletion.version).toBe("v1");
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

  it("fails closed when the customer collection cannot be read", async () => {
    const store = seeded();
    store.listAll = async () => { throw new Error("store down"); };
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor }),
    ).rejects.toMatchObject({ code: "duplicate_check_failed", status: 503 });
    expect(store.writes).toEqual([]);
  });

  it("fails closed when the scan hits its page cap", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, "Total Orders": 1 },
    }, { truncated: true });
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor }),
    ).rejects.toMatchObject({ code: "duplicate_check_incomplete", status: 409 });
    expect(store.writes).toEqual([]);
  });

  it("deletes a document whose id is a literal code with letters and digits", async () => {
    const store = memoryStore({
      "Customers/WIND-12345678": { "First Name": "No mail", "Total Orders": 0 },
    });
    const result = await deleteCustomerDocument({
      store, customerId: "WIND-12345678", identifier: "WIND-12345678", actor,
    });
    expect(result.identifierType).toBe("id");
    expect(store.map.has("Customers/WIND-12345678")).toBe(false);
  });

  it("deletes nothing and writes no audit row when the version precondition fails", async () => {
    const store = seeded();
    // مخزن بيحترم شرط النسخة زي Firestore: نسخة مختلفة = رفض الدفعة كلها.
    store.commit = async (batch) => {
      const versioned = batch.find((w) => w.delete && w.version);
      if (versioned && versioned.version !== "v1") {
        throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      }
      store.writes.push(...batch);
    };
    // المستند اتغيّر بعد القراءة: النسخة اللي في الـcommit بقت قديمة
    const original = store.get;
    store.get = async (collection, id) => {
      const record = await original(collection, id);
      return record ? { ...record, version: "v2" } : null;
    };
    const error = await deleteCustomerDocument({
      store, customerId: EMAIL, identifier: EMAIL, actor,
    }).catch((e) => e);

    expect(error).toBeInstanceOf(CustomerDeleteError);
    expect(error.code).toBe("customer_changed");
    expect(error.status).toBe(409);
    // ولا حذف ولا صف تدقيق
    expect(store.writes).toEqual([]);
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(true);
    expect([...store.map.keys()].some((key) => key.startsWith(`${AUDIT_COLLECTION}/`))).toBe(false);
  });

  it("keeps the error type checkable", async () => {
    const store = seeded();
    const error = await deleteCustomerDocument({ store, customerId: "", identifier: "", actor }).catch((e) => e);
    expect(error).toBeInstanceOf(CustomerDeleteError);
  });
});

// الحالات اللي المطابق بيعتبرها «نفس العميل» ولازم الفحص يمسكها كلها.
// كل حالة: مفيش commit خالص، والمستند الهدف لسه موجود.
describe("deleteCustomerDocument — مستند تاني لنفس العميل", () => {
  const expectRefusal = async (store, code = "ambiguous_customer_documents") => {
    await expect(
      deleteCustomerDocument({ store, customerId: EMAIL, identifier: EMAIL, actor }),
    ).rejects.toMatchObject({ code, status: 409 });
    expect(store.writes).toEqual([]);
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(true);
  };

  it("catches the same email in a different case", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: "WindEGP@Gmail.com", "Total Orders": 2 },
      "Customers/dup-1": { Email: "windegp@gmail.com", "Total Orders": 0 },
    });
    await expectRefusal(store);
  });

  it("catches a document that uses `email` instead of `Email`", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, "Total Orders": 2 },
      "Customers/dup-2": { email: "WINDEGP@gmail.com", "Total Orders": 0 },
    });
    await expectRefusal(store);
  });

  it("catches the same phone in local vs international form", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, Phone: PHONE, "Total Orders": 2 },
      "Customers/dup-3": { Phone: "+201055351494", "Total Orders": 0 },
    });
    await expectRefusal(store);
  });

  it("catches a document that uses `phone` instead of `Phone`", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, Phone: PHONE, "Total Orders": 2 },
      "Customers/dup-4": { phone: "00201055351494", "Total Orders": 0 },
    });
    await expectRefusal(store);
  });

  it("catches a document whose id is the same phone", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, Phone: PHONE, "Total Orders": 2 },
      "Customers/+201055351494": { "Total Orders": 0 },
    });
    await expectRefusal(store);
  });

  it("catches a document whose id is the same email in another case", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, "Total Orders": 2 },
      "Customers/WindEGP@Gmail.com": { "Total Orders": 0 },
    });
    await expectRefusal(store);
  });

  it("still deletes when the only other documents are different customers", async () => {
    const store = memoryStore({
      [`Customers/${EMAIL}`]: { Email: EMAIL, Phone: PHONE, "Total Orders": 2 },
      "Customers/other@x.com": { Email: "other@x.com", Phone: "01111111111" },
      "Customers/another@x.com": { email: "another@x.com", phone: "+201000000000" },
    });
    const result = await deleteCustomerDocument({ store, customerId: EMAIL, identifier: PHONE, actor });
    expect(result.customerId).toBe(EMAIL);
    expect(store.map.has(`Customers/${EMAIL}`)).toBe(false);
    expect(store.map.has("Customers/other@x.com")).toBe(true);
  });
});
