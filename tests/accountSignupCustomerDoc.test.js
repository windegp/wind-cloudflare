import { describe, it, expect } from "vitest";
import { ensureCustomerDocument } from "@/lib/customerAccount";

function memoryStore(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const commits = [];
  return {
    docs,
    commits,
    async get(collection, id) {
      const key = `${collection}/${id}`;
      if (!docs.has(key)) return null;
      return { id, data: docs.get(key), version: 1 };
    },
    async commit(writes) {
      commits.push(writes);
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        if (w.delete) docs.delete(key);
        else if (w.create) {
          if (docs.has(key)) throw new Error("already_exists");
          docs.set(key, w.data);
        } else {
          docs.set(key, { ...(docs.get(key) || {}), ...w.data });
        }
      }
      return { ok: true };
    },
  };
}

const profile = { firstName: "إسلام", lastName: "عبد الحكيم", address: "١٢ شارع النيل", city: "المعادي", governorate: "القاهرة" };

describe("مستند العميل عند التسجيل", () => {
  it("التسجيل الجديد بيكتب مستند Customers واحد بالشكل اللي الشيك أوت بيكتبه", async () => {
    const store = memoryStore();
    const r = await ensureCustomerDocument({ email: "New@Example.com", phone: "+201055351494", profile, store });
    expect(r).toMatchObject({ ok: true, created: true, id: "new@example.com" });
    const doc = store.docs.get("Customers/new@example.com");
    expect(doc).toMatchObject({
      "First Name": "إسلام",
      "Last Name": "عبد الحكيم",
      Email: "new@example.com",
      Phone: "01055351494",
      "Default Address City": "المعادي",
      "Default Address Province": "القاهرة",
      data_source: "WIND_Web",
      accountEmail: "new@example.com",
    });
    expect(typeof doc.last_active).toBe("string");
    expect(typeof doc.accountCreatedAt).toBe("string");
    // مفيش أي عدّاد: العدّادات بتتكتب من مسار الطلب وحده.
    expect(doc).not.toHaveProperty("Total Orders");
    expect(doc).not.toHaveProperty("Total Spent");
    expect(doc).not.toHaveProperty("status");
    expect(doc).not.toHaveProperty("segments");
    expect(store.docs.size).toBe(1);
  });

  it("التسجيل المتكرر ما بيكررش المستند ولا بيصفّر حاجة", async () => {
    const store = memoryStore();
    await ensureCustomerDocument({ email: "a@b.com", phone: "+201000000000", profile, store });
    const before = store.docs.get("Customers/a@b.com");
    const again = await ensureCustomerDocument({ email: "A@B.com", phone: "+201000000000", profile, store });
    expect(again).toMatchObject({ created: false });
    expect(store.docs.size).toBe(1);
    expect(store.docs.get("Customers/a@b.com")).toEqual(before);
  });

  it("مستند عميل جاي من الشيك أوت ما بيتمسحش ولا بتتصفّر عدّاداته", async () => {
    const store = memoryStore({
      "Customers/c@d.com": {
        "First Name": "",
        Email: "c@d.com",
        "Total Orders": 4,
        "Total Spent": 1750,
        "Last_Order_Status": "Completed",
        status: "VIP_Customer",
        segments: ["vip"],
        last_active: "2026-12-01T10:00:00.000Z",
      },
    });
    const r = await ensureCustomerDocument({ email: "c@d.com", phone: "201111111111", profile, store });
    expect(r).toMatchObject({ created: false });
    const doc = store.docs.get("Customers/c@d.com");
    expect(doc["Total Orders"]).toBe(4);
    expect(doc["Total Spent"]).toBe(1750);
    expect(doc.status).toBe("VIP_Customer");
    expect(doc.segments).toEqual(["vip"]);
    expect(doc.last_active).toBe("2026-12-01T10:00:00.000Z");
    // بيكمّل الفاضي بس.
    expect(doc["First Name"]).toBe("إسلام");
    expect(doc.Phone).toBe("01111111111");
  });
});
