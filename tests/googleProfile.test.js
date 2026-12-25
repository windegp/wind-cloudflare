import { describe, expect, it } from "vitest";
import { cleanProfile, ensureGoogleCustomer, saveProfile, readProfile } from "@/lib/googleProfile";

function memory() {
  const docs = new Map();
  return {
    docs,
    get: async (c, id) => (docs.has(`${c}/${id}`) ? { data: docs.get(`${c}/${id}`), version: 1 } : null),
    commit: async (writes) => { for (const w of writes) docs.set(`${w.collection}/${w.id}`, { ...(w.merge ? docs.get(`${w.collection}/${w.id}`) : {}), ...w.data }); },
    query: async (_c, { filters: [f] }) => [...docs].filter(([k, d]) => k.startsWith("Orders/") && d[f.field] === f.value).map(([k, data]) => ({ id: k.slice(7), data })),
  };
}
const session = { sub: "123456", email: "m@x.com" };

describe("ملف عميل جوجل", () => {
  it("يظهر في الأدمن من أول دخول، ولا يمسح بطاقة موجودة", async () => {
    const store = memory();
    await ensureGoogleCustomer({ ...session, name: "منى أحمد" }, { store });
    expect(store.docs.get("Customers/m@x.com")).toMatchObject({ "First Name": "منى", "Total Orders": 0 });
    store.docs.get("Customers/m@x.com")["Total Orders"] = 3;
    await saveProfile(session, cleanProfile({ phone: "01000000000", address: "شارع" }), { store });
    expect(store.docs.get("Customers/m@x.com")).toMatchObject({ "Total Orders": 3, "First Name": "منى", Phone: "01000000000" });
    await saveProfile(session, cleanProfile({ firstName: "منى السيد" }), { store });
    await ensureGoogleCustomer({ ...session, name: "Mona A" }, { store });
    expect(store.docs.get("Customers/m@x.com")["First Name"]).toBe("منى السيد");
  });

  it("يأخذ العنوان من آخر طلب لو لم يكتبه، ولا يقرأ طلبات غيره", async () => {
    const store = memory();
    store.docs.set("Orders/A", { accountGoogleSub: "123456", "Shipping Address1": "عنواني", "Created at": "2026-12-25" });
    store.docs.set("Orders/B", { accountGoogleSub: "999999", "Shipping Address1": "غيري", "Created at": "2026-12-26" });
    expect((await readProfile(session, { store })).address).toBe("عنواني");
  });

  it("يرفض رقم موبايل غير صحيح", () => {
    expect(cleanProfile({ phone: "123" })).toBeNull();
  });
});

describe("قائمة المحافظات", () => {
  it("فورم «بياناتي» مطابق لصفحة الدفع حرفيًا", async () => {
    const { readFileSync } = await import("node:fs");
    const { EGYPT_GOVERNORATES } = await import("@/lib/governorates");
    const page = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");
    const block = page.match(/const governorates = \[([\s\S]*?)\];/)[1];
    expect([...block.matchAll(/["']([^"']+)["']/g)].map((m) => m[1])).toEqual(EGYPT_GOVERNORATES);
  });
});
