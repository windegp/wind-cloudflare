// عميل واحد لكل شخص: مفتاح الرقم من مسار المشتركين، وسجل الأسماء القديمة
// بعد تغيير البريد، ما يعملوش صف تاني في قائمة العملاء.
import { describe, expect, it, vi } from "vitest";
import { registerNewCustomer } from "@/lib/newCustomerRegistration";
import { ensureGoogleCustomer } from "@/lib/googleProfile";
import { EMAIL_ALIASES_COLLECTION } from "@/lib/accountEmailChange";

function memoryStore(seed = {}) {
  const docs = new Map(Object.entries(seed));
  return {
    docs,
    async get(collection, id) {
      const key = `${collection}/${id}`;
      return docs.has(key) ? { id, data: docs.get(key), version: 1 } : null;
    },
    async commit(writes) {
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        if (write.create) {
          if (docs.has(key)) throw new Error("already_exists");
          docs.set(key, write.data);
        } else {
          docs.set(key, { ...(docs.get(key) || {}), ...write.data });
        }
      }
      return { ok: true };
    },
    async query(collection, { filters = [], limit = 10 } = {}) {
      const rows = [];
      for (const [key, data] of docs) {
        if (!key.startsWith(`${collection}/`)) continue;
        const ok = filters.every((filter) => String(data?.[filter.field] ?? "") === String(filter.value));
        if (ok) rows.push({ id: key.slice(collection.length + 1), data });
        if (rows.length >= limit) break;
      }
      return rows;
    },
    customerKeys() {
      return [...docs.keys()].filter((key) => key.startsWith("Customers/")).map((key) => key.replace("Customers/", ""));
    },
  };
}

const notify = () => vi.fn(async () => ({ ok: true }));

describe("مفتاح الرقم من مسار المشتركين", () => {
  it("الدخول برمز البريد بيكتب في مستند الرقم، مش بيعمل مستند تاني", async () => {
    const store = memoryStore({
      // المشترك لعب بالرقم: المستند مفتاحه الرقم ومعاه اسمه.
      "Customers/01055351494": { Email: "doaa@example.com", Phone: "01055351494", "First Name": "دعاء" },
    });
    const send = notify();
    const result = await registerNewCustomer({
      email: "doaa@example.com", phone: "01055351494", source: "email_code", store, notify: send,
    });
    expect(result.ok).toBe(true);
    expect(result.created).toBe(false);
    expect(store.customerKeys()).toEqual(["01055351494"]);
    expect(send).not.toHaveBeenCalled();
    expect(store.docs.get("Customers/01055351494")["First Name"]).toBe("دعاء");
  });

  it("بلا رقم معروف في الطلب، البريد الموجود هو اللي بيتكتب فيه", async () => {
    const store = memoryStore({
      "Customers/doaa@example.com": { Email: "doaa@example.com", "Total Orders": 3 },
    });
    const result = await registerNewCustomer({ email: "doaa@example.com", source: "email_code", store, notify: notify() });
    expect(result.created).toBe(false);
    expect(store.customerKeys()).toEqual(["doaa@example.com"]);
    expect(store.docs.get("Customers/doaa@example.com")["Total Orders"]).toBe(3);
  });

  it("شخص جديد فعلًا: مستند واحد بمفتاح البريد وإشعار واحد", async () => {
    const store = memoryStore();
    const send = notify();
    const result = await registerNewCustomer({ email: "new@example.com", source: "footer_banner", store, notify: send });
    expect(result.created).toBe(true);
    expect(store.customerKeys()).toEqual(["new@example.com"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("مستندان لنفس الشخص (حالة ملتبسة): بيكتب في مستند البريد وما بيعملش تالت", async () => {
    const store = memoryStore({
      "Customers/doaa@example.com": { Email: "doaa@example.com" },
      "Customers/01055351494": { Phone: "01055351494", "Total Orders": 5 },
    });
    const result = await registerNewCustomer({ email: "doaa@example.com", phone: "01055351494", source: "email_code", store, notify: notify() });
    expect(result.created).toBe(false);
    expect(store.customerKeys().sort()).toEqual(["01055351494", "doaa@example.com"]);
  });
});

describe("فشل التحقق من وجود الشخص", () => {
  it("ما بيعملش مستند جديد لما القراءة تفشل (فشل مغلق)", async () => {
    const store = memoryStore({ "Customers/01055351494": { Phone: "01055351494" } });
    store.get = async () => { throw new Error("store_down"); };
    const send = notify();
    const result = await registerNewCustomer({ email: "doaa@example.com", phone: "01055351494", source: "email_code", store, notify: send });
    expect(result.ok).toBe(false);
    // السبب ممكن يكون unresolved أو conflict — الشرط الحقيقي إن مفيش مستند جديد.
    expect(["unresolved", "target_unresolved", "conflict"]).toContain(result.reason);
    expect(store.customerKeys()).toEqual(["01055351494"]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("سجل الأسماء القديمة بعد تغيير البريد", () => {
  it("البريد الجديد بيكتب في مستند البريد القديم صاحب الطلبات", async () => {
    const store = memoryStore({
      "Customers/old@example.com": { Email: "old@example.com", "Total Orders": 7 },
      [`${EMAIL_ALIASES_COLLECTION}/new@example.com`]: { emails: ["new@example.com", "old@example.com"] },
    });
    const send = notify();
    const result = await registerNewCustomer({ email: "new@example.com", source: "email_code", store, notify: send });
    expect(result.created).toBe(false);
    expect(store.customerKeys()).toEqual(["old@example.com"]);
    expect(store.docs.get("Customers/old@example.com")["Total Orders"]).toBe(7);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("بطاقة جوجل", () => {
  it("بتفضل معروفة كمصدر جوجل في الأدمن", async () => {
    const store = memoryStore();
    const result = await ensureGoogleCustomer({ sub: "sub-1", email: "g@example.com", name: "منى أحمد" }, { store });
    expect(result.created).toBe(true);
    expect(store.docs.get("Customers/g@example.com")).toMatchObject({
      "First Name": "منى",
      data_source: "WIND_Google",
      signup_source: "google",
    });
  });
});
