import { describe, expect, it, vi } from "vitest";
import { NEXT_ORDER_CODE_ALPHABET, ensureNextOrderCode, nextOrderCodeFor } from "@/lib/orderEmailExtras";

const FORMAT = /^WIND-[2-9A-HJ-KM-NP-Z]{4}-[2-9A-HJ-KM-NP-Z]{4}$/;

// نفس القواعد اللي الكود بيمر بيها: تحقق الخصم + تحقق لوحة الأكواد.
const PROMO_CODE_RE = /^[A-Za-z0-9_.@+-]{1,200}$/;
const ADMIN_CODE_RE = /^[A-Z0-9_-]+$/i;

describe("next-order code format", () => {
  it("is two groups of four, without look-alike characters", async () => {
    const code = await nextOrderCodeFor("WIND-76877-PR");
    expect(code).toMatch(FORMAT);
    expect(code).toHaveLength(14);
    expect(code.startsWith("WIND-")).toBe(true);
    // الجزء العشوائي فقط؛ بادئة WIND فيها I بحكم الاسم.
    expect(code.replace(/^WIND-/, "")).not.toMatch(/[0O1IL]/);
    expect(PROMO_CODE_RE.test(code)).toBe(true);
    expect(ADMIN_CODE_RE.test(code)).toBe(true);
    expect(NEXT_ORDER_CODE_ALPHABET).not.toMatch(/[0O1IL]/);
  });

  it("is deterministic per order", async () => {
    const first = await nextOrderCodeFor("WIND-12345-AB");
    const second = await nextOrderCodeFor("WIND-12345-AB");
    expect(second).toBe(first);
  });

  it("stays unique across orders", async () => {
    const codes = new Set();
    for (let i = 0; i < 500; i += 1) {
      codes.add(await nextOrderCodeFor(`WIND-${10000 + i}-AB`));
    }
    expect(codes.size).toBe(500);
  });

  it("uses the whole alphabet without bias toward one group", async () => {
    const seen = new Set();
    for (let i = 0; i < 400; i += 1) {
      const code = await nextOrderCodeFor(`WIND-${20000 + i}-ZZ`);
      for (const char of code.replace("WIND-", "").replace("-", "")) seen.add(char);
    }
    // 8 رموز × 400 كود = 3200 محاولة؛ المفروض نلمس أغلب الـ31 رمزًا.
    expect(seen.size).toBeGreaterThan(25);
    expect([...seen].every((char) => NEXT_ORDER_CODE_ALPHABET.includes(char))).toBe(true);
  });
});

function makeStore({ enabled = true, percent = 10 } = {}) {
  const docs = new Map();
  const commits = [];
  return {
    docs,
    commits,
    getData: vi.fn(async (collection, id) => {
      if (collection === "settings") return { promotions: { nextOrderEmail: { enabled, percent } } };
      return docs.get(`${collection}/${id}`) ?? null;
    }),
    get: vi.fn(async (collection, id) => (docs.has(`${collection}/${id}`) ? { data: docs.get(`${collection}/${id}`), version: "v1" } : null)),
    query: vi.fn(async (collection, { filters = [] } = {}) =>
      [...docs.entries()]
        .filter(([key]) => key.startsWith(`${collection}/`))
        .map(([key, data]) => ({ id: key.slice(collection.length + 1), data, version: "v1" }))
        .filter((row) => filters.every((f) => (f.op === "EQUAL" ? row.data[f.field] === f.value : true)))),
    commit: vi.fn(async (writes) => {
      commits.push(writes);
      for (const write of writes) docs.set(`${write.collection}/${write.id}`, write.data);
    }),
  };
}

describe("ensureNextOrderCode", () => {
  it("creates one code per order in the new format and binds it to the customer", async () => {
    const store = makeStore();
    const result = await ensureNextOrderCode({
      orderId: "WIND-55555-AB",
      customer: { email: "Islam@Example.com", phone: "01055351494" },
      isFirstOrder: true,
      store,
    });
    expect(result.code).toMatch(FORMAT);
    expect(result.percent).toBe(10);
    const doc = store.docs.get(`promoCodes/${result.code}`);
    expect(doc).toMatchObject({
      code: result.code,
      type: "percent",
      value: 10,
      usageType: "single_use",
      maxUses: 1,
      boundEmail: "islam@example.com",
      boundPhone: "01055351494",
      sourceOrderId: "WIND-55555-AB",
      source: "next_order_email",
    });
  });

  it("reuses a code already issued for the same order instead of making a second one", async () => {
    const store = makeStore();
    // كود بصيغة قديمة اتصدر لنفس الطلب قبل التغيير.
    store.docs.set("promoCodes/WINDD3449BF863", {
      code: "WINDD3449BF863", type: "percent", value: 10, usageType: "single_use",
      sourceOrderId: "WIND-55555-AB", boundEmail: "islam@example.com",
    });
    const result = await ensureNextOrderCode({
      orderId: "WIND-55555-AB", customer: { email: "islam@example.com" }, isFirstOrder: true, store,
    });
    expect(result.code).toBe("WINDD3449BF863");
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("does nothing for repeat orders or when the toggle is off", async () => {
    const repeat = makeStore();
    expect(await ensureNextOrderCode({ orderId: "WIND-1-AA", isFirstOrder: false, store: repeat })).toBeNull();
    expect(repeat.commit).not.toHaveBeenCalled();

    const off = makeStore({ enabled: false });
    expect(await ensureNextOrderCode({ orderId: "WIND-2-AA", isFirstOrder: true, store: off })).toBeNull();
    expect(off.commit).not.toHaveBeenCalled();
  });
});
