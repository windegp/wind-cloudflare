// أول دخول بجوجل يختم `accountCreatedAt` مرة واحدة، وبعد كده ما بيتغيّرش.
// السبب: من غير تاريخ حساب متحقق، مبالغ الحساب بتتخفي («—») للأبد. والختم
// نفسه هو الحارس اللي بيمنع رقمًا مُعاد تدويره من رؤية تاريخ غيره.
import { describe, expect, it } from "vitest";
import { ensureGoogleCustomer } from "@/lib/googleProfile";
import { mapOrderRowForHide, readAccountCreatedAtByEmail } from "@/lib/accountOrders";

function memory(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const commits = [];
  return {
    docs, commits,
    get: async (c, id) => (docs.has(`${c}/${id}`) ? { data: docs.get(`${c}/${id}`), version: 1 } : null),
    commit: async (writes) => {
      for (const w of writes) {
        commits.push(w);
        docs.set(`${w.collection}/${w.id}`, { ...(w.merge ? docs.get(`${w.collection}/${w.id}`) : {}), ...w.data });
      }
    },
    query: async () => [],
  };
}

const session = { sub: "123456", email: "m@x.com", name: "منى أحمد" };
const writtenDate = (store) => store.commits
  .filter((w) => w.collection === "Customers" && w.id === "m@x.com" && "accountCreatedAt" in (w.data || {}))
  .map((w) => w.data.accountCreatedAt);

describe("ختم تاريخ الحساب عند أول دخول بجوجل", () => {
  it("يختم التاريخ لما المستند موجود بلا تاريخ", async () => {
    const store = memory({ "Customers/m@x.com": { Email: "m@x.com", data_source: "WIND_Google" } });
    await ensureGoogleCustomer(session, { store });
    const stamped = writtenDate(store);
    expect(stamped).toHaveLength(1);
    expect(Number.isFinite(Date.parse(stamped[0]))).toBe(true);
    expect(store.docs.get("Customers/m@x.com").accountCreatedAt).toBe(stamped[0]);
    // والكتابة merge بتاريخ المستند (version) مش استبدال للمستند.
    const write = store.commits.find((w) => w.collection === "Customers" && "accountCreatedAt" in (w.data || {}));
    expect(write.merge).toBe(true);
    expect(write.version).toBe(1);
  });

  it("الدخول التاني ما بيغيّرش التاريخ المخزَّن", async () => {
    const first = "2026-12-01T09:00:00.000Z";
    const store = memory({ "Customers/m@x.com": { Email: "m@x.com", accountCreatedAt: first } });
    await ensureGoogleCustomer(session, { store });
    await ensureGoogleCustomer(session, { store });
    expect(store.docs.get("Customers/m@x.com").accountCreatedAt).toBe(first);
    expect(writtenDate(store)).toHaveLength(0);
  });

  it("مستند جديد بيتكتب بتاريخه في نفس إنشائه (كتابة واحدة بس)", async () => {
    const store = memory();
    await ensureGoogleCustomer(session, { store });
    const doc = store.docs.get("Customers/m@x.com");
    expect(Number.isFinite(Date.parse(doc.accountCreatedAt))).toBe(true);
    const writes = store.commits.filter((w) => w.collection === "Customers" && w.id === "m@x.com");
    expect(writes).toHaveLength(1);
    expect(writes[0].create).toBe(true);
    expect(writes[0].data.accountCreatedAt).toBe(doc.accountCreatedAt);
  });

  it("قراءة التاريخ بالبريد: نص صالح أو null، وبلا مستند = null", async () => {
    const store = memory({
      "Customers/a@x.com": { accountCreatedAt: "2026-12-01T09:00:00.000Z" },
      "Customers/b@x.com": { accountCreatedAt: "" },
    });
    expect(await readAccountCreatedAtByEmail("a@x.com", { store })).toBe("2026-12-01T09:00:00.000Z");
    expect(await readAccountCreatedAtByEmail("b@x.com", { store })).toBe(null);
    expect(await readAccountCreatedAtByEmail("c@x.com", { store })).toBe(null);
    expect(await readAccountCreatedAtByEmail("", { store })).toBe(null);
  });
});

describe("قاعدة الإخفاء ما اتكسرتش", () => {
  const row = (createdAt) => ({
    id: "WIND-1",
    data: {
      "Order Number": 1888, Phone: "01055351495", "Created at": createdAt,
      Total: 1320, Currency: "EGP", "Financial Status": "pending",
      lineItems: [{ productTitle: "فستان", quantity: 1, price: 1250 }],
    },
  });

  it("حساب بلا تاريخ: الطلبات معتّمة (رقم مُعاد تدويره ما بياخدش تاريخ غيره)", async () => {
    const mapped = await mapOrderRowForHide(row("2026-12-29 11:57:05"), null);
    expect(mapped.masked).toBe(true);
    expect(mapped.status).toBe("");
    expect(mapped.orderNumber).toBe(null);
    expect(mapped.items).toEqual([]);
    expect(mapped.total).toBe(null);
  });

  it("طلب قبل تاريخ الحساب يفضل معتّم، وطلب بعده بيبان", async () => {
    const accountMs = Date.parse("2026-12-29T09:00:00.000Z");
    const before = await mapOrderRowForHide(row("2026-12-01 10:00:00"), accountMs);
    const after = await mapOrderRowForHide(row("2026-12-29 11:57:05"), accountMs);
    expect(before.masked).toBe(true);
    expect(before.orderNumber).toBe(null);
    expect(after.masked).toBe(false);
    expect(after.orderNumber).toBe(1888);
    expect(after.total).toBe(1320);
  });
});
