// Account restrict: تعارض مستندات العميل (G2)، ومصدر تعبئة العنوان (G1).
// كل الاختبارات على دوال السيرفر نفسها — مفيش أي اعتماد على إخفاء في الواجهة.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import {
  listAccountOrders,
  readAccountCreatedAtDetailed,
  resolveAccountDateMs,
  subOrderDocs,
} from "@/lib/accountOrders";
import { listGoogleOrders, readProfile } from "@/lib/googleProfile";
import { linkAccounts, GOOGLE_PROFILES, PHONE_PROFILES } from "@/lib/accountLink";
import { stampAccountLogin } from "@/lib/customerAccount";

const PHONE = "01026628476";
const SUB = "109876543210987654321";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_DATE = daysAgo(10);

let docs;
const key = (collection, id) => `${collection}/${id}`;

function makeStore({ failQuery = false, failGet = false } = {}) {
  return {
    docs,
    get: async (collection, id) => {
      if (failGet) throw Object.assign(new Error("down"), { code: "UNAVAILABLE" });
      const row = docs.get(key(collection, id));
      return row ? { id, data: structuredClone(row), version: "v1" } : null;
    },
    query: async (collection, options = {}) => {
      if (failQuery) throw Object.assign(new Error("down"), { code: "UNAVAILABLE" });
      const filter = options.filters?.[0];
      return [...docs.entries()]
        .filter(([k]) => k.startsWith(`${collection}/`))
        .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data) }))
        .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
        .slice(options.offset || 0)
        .slice(0, options.limit || 50);
    },
    commit: async (writes) => {
      for (const write of writes) {
        const k = key(write.collection, write.id);
        docs.set(k, write.merge ? { ...(docs.get(k) || {}), ...structuredClone(write.data) } : structuredClone(write.data));
      }
    },
  };
}

const order = (id, fields) => docs.set(key("Orders", id), {
  "Created at": daysAgo(2), "Financial Status": "paid", Total: 500, Currency: "EGP", ...fields,
});

beforeEach(() => { docs = new Map(); });

describe("G2 — تعارض مستندات العميل", () => {
  it("مستند واحد بتاريخ صالح: ok", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ok", value: ACCOUNT_DATE, ids: [PHONE] });
    expect((await resolveAccountDateMs(PHONE, { accountCreatedAt: read.value })).ms).toBe(Date.parse(ACCOUNT_DATE));
  });

  it("مستندان بتاريخين مختلفين: ambiguous ومفيش تاريخ", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: daysAgo(30) });
    docs.set(key("Customers", "old@example.com"), { Email: "old@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(300) });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "different_dates" });
    expect(read.ids).toHaveLength(2);
  });

  it("مستند بتاريخ وآخر بلا تاريخ: ambiguous", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "other@example.com"), { Email: "other@example.com", accountPhone: PHONE });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "missing_on_some" });
  });

  it("تاريخ تالف: ambiguous مش صفر ومش تخمين", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: "not a date" });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "invalid_date" });
    expect((await resolveAccountDateMs(PHONE, { accountCreatedAt: read.value })).ms).toBeNull();
  });

  it("رقم هاتف مختلف على مستند مطابق: ambiguous", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "third@example.com"), { Email: "third@example.com", accountPhone: PHONE, Phone: "01111111111", accountCreatedAt: ACCOUNT_DATE });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "phone_mismatch" });
  });

  it("مستندان بنفس التاريخ الصالح: ok", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "same@example.com"), { Email: "same@example.com", accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    expect(await readAccountCreatedAtDetailed(PHONE, { store: makeStore() })).toMatchObject({ state: "ok", value: ACCOUNT_DATE });
  });

  it("فشل القراءة: state=error (fail closed)، مش «مفيش تاريخ»", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore({ failQuery: true }) });
    expect(read).toMatchObject({ state: "error", value: null, error: "UNAVAILABLE" });
  });

  it("في حالة التعارض كل طلبات الحساب معتّمة (بلا رقم ولا حالة ولا منتجات)", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: daysAgo(30) });
    docs.set(key("Customers", "x@example.com"), { Email: "x@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(300) });
    order("P1", { Phone: PHONE, "Order Number": 1900, lineItems: [{ productTitle: "قميص", quantity: 1, price: 500 }] });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: read.value, now: Date.now(), store: makeStore() });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ masked: true, orderNumber: null, status: "", items: [] });
    expect(orders[0].id).toMatch(/^masked-/);
  });
});

describe("G1 — تعبئة العنوان من readProfile", () => {
  const link = async () => {
    docs.set(key(GOOGLE_PROFILES, SUB), { email: "m@x.com", createdAt: Date.now() });
    docs.set(key(PHONE_PROFILES, PHONE), { phone: PHONE });
    await linkAccounts({ googleSub: SUB, phone: PHONE, store: makeStore(), now: Date.now() });
  };
  const session = { method: "google", sub: SUB, email: "m@x.com" };

  it("ما بتتسحبش من طلب معتّم (أقدم من إنشاء الحساب)", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    await link();
    order("OLD", { accountGoogleSub: SUB, "Created at": daysAgo(20), "Shipping Address1": "عنوان قديم", "Shipping City": "قديم" });
    const profile = await readProfile(session, { store: makeStore() });
    expect(profile.address).toBe("");
    expect(profile.city).toBe("");
    expect(JSON.stringify(profile)).not.toContain("عنوان قديم");
  });

  it("بتتسحب من أول طلب صالح وغير معتّم", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    await link();
    order("OLD", { accountGoogleSub: SUB, "Created at": daysAgo(20), "Shipping Address1": "عنوان قديم" });
    order("NEW", { accountGoogleSub: SUB, "Created at": daysAgo(2), "Shipping Address1": "عنواني", "Shipping City": "القاهرة", "Shipping Province": "القاهرة", Phone: PHONE });
    const profile = await readProfile(session, { store: makeStore() });
    expect(profile.address).toBe("عنواني");
    expect(profile.city).toBe("القاهرة");
  });

  it("ما بتتسحبش من سلة متروكة ولا مسودة", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    await link();
    order("CART", { accountGoogleSub: SUB, "Financial Status": "abandoned", "Shipping Address1": "سلة متروكة" });
    order("DRAFT", { accountGoogleSub: SUB, Name: "DRAFT-2026-9", "Shipping Address1": "مسودة" });
    const profile = await readProfile(session, { store: makeStore() });
    expect(profile.address).toBe("");
    expect(JSON.stringify(profile)).not.toContain("سلة متروكة");
    expect(JSON.stringify(profile)).not.toContain("مسودة");
  });

  it("مفيش طلب صالح ⇒ العنوان فاضي، ولو فيه طلب معتّم بس", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    await link();
    order("OLD", { accountGoogleSub: SUB, "Created at": daysAgo(20), "Shipping Address1": "قديم" });
    expect((await readProfile(session, { store: makeStore() })).address).toBe("");
  });

  it("تعارض تاريخ الحساب ⇒ مفيش تعبئة عنوان (fail closed)", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "dup@example.com"), { Email: "dup@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
    await link();
    order("NEW", { accountGoogleSub: SUB, "Created at": daysAgo(2), "Shipping Address1": "عنواني" });
    expect((await readProfile(session, { store: makeStore() })).address).toBe("");
  });
});

describe("قائمة طلبات جوجل قبل الربط: فلتر نوع الطلب فقط", () => {
  it("السلال المتروكة والمسودات مش في القائمة، والطلبات بتظهر", async () => {
    order("A", { accountGoogleSub: SUB, "Order Number": 1901 });
    order("CART", { accountGoogleSub: SUB, "Financial Status": "abandoned" });
    order("DRAFT", { accountGoogleSub: SUB, attemptOrderId: "attempt-1" });
    const rows = await listGoogleOrders(SUB, { store: makeStore() });
    expect(rows.map((row) => row.id)).toEqual(["A"]);
  });
});

describe("الربط وخروج/دخول ما بيفكّوش التعتيم", () => {
  it("بعد الربط وختم الدخول: الطلب القديم لسه معتّم، والجديد كامل", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key(GOOGLE_PROFILES, SUB), { email: "m@x.com" });
    docs.set(key(PHONE_PROFILES, PHONE), { phone: PHONE });
    order("OLD", { accountGoogleSub: SUB, "Created at": daysAgo(20), "Order Number": 1500 });
    order("NEW", { accountGoogleSub: SUB, "Created at": daysAgo(2), "Order Number": 1902 });
    await linkAccounts({ googleSub: SUB, phone: PHONE, store: makeStore(), now: Date.now() });
    // خروج ودخول جديد: الختم ما بيغيّرش تاريخًا موجودًا.
    const stamp = await stampAccountLogin({ phone: PHONE, now: Date.now(), store: makeStore() });
    expect(stamp.reason).toBe("already_set");
    const rows = await subOrderDocs(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE), store: makeStore() });
    const masked = rows.filter((row) => row.masked);
    expect(masked.map((row) => row.id)).toHaveLength(1);
    expect(masked[0]).not.toHaveProperty("data");
    expect(rows.find((row) => !row.masked)).toMatchObject({ masked: false });
  });
});

// ── اكتمال قراءة مستندات العميل (G2) ────────────────────────────────────────
// `limit` واحد كان ممكن يخلي تعارض في مستند مش مقروء يمر كأن المستندات كلها
// متطابقة. القاعدة: إما تُقرأ كل المستندات المطابقة، أو ambiguous وبلا تاريخ.
describe("G2: اكتمال قراءة كل مستندات العميل", () => {
  it("٦ مستندات مطابقة: أول ٥ متفقين والسادس بتاريخ مختلف ⇒ ambiguous", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    for (let i = 1; i <= 4; i += 1) {
      docs.set(key("Customers", `same${i}@example.com`), { Email: `same${i}@example.com`, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    }
    docs.set(key("Customers", "sixth@example.com"), { Email: "sixth@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "different_dates" });
    expect(read.ids).toHaveLength(6);
    // مفيش تفاصيل أي طلب: بلا تاريخ حساب كل الصفوف معتّمة.
    docs.set(key("Orders", "A"), { Phone: PHONE, "Created at": daysAgo(2), "Financial Status": "paid", Total: 500, "Order Number": 1901 });
    const page = await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: read.value, accountDateMs: null, store: makeStore() });
    expect(page.orders[0]).toMatchObject({ masked: true, orderNumber: null, status: "" });
    expect(JSON.stringify(page.orders)).not.toContain("1901");
  });

  it("٦ مستندات: خمسة بتاريخ والسادس بلا تاريخ ⇒ ambiguous (missing_on_some)", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    for (let i = 1; i <= 4; i += 1) {
      docs.set(key("Customers", `same${i}@example.com`), { Email: `same${i}@example.com`, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    }
    docs.set(key("Customers", "sixth@example.com"), { Email: "sixth@example.com", accountPhone: PHONE });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "missing_on_some" });
    expect(read.ids).toHaveLength(6);
  });

  it("التعارض في الصفحة التانية (٢٦ مستندًا) بيتقرأ مش بيتجاهَل", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    for (let i = 1; i <= 24; i += 1) {
      docs.set(key("Customers", `same${i}@example.com`), { Email: `same${i}@example.com`, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    }
    docs.set(key("Customers", "late@example.com"), { Email: "late@example.com", accountPhone: PHONE, accountCreatedAt: daysAgo(500) });
    const read = await readAccountCreatedAtDetailed(PHONE, { store: makeStore() });
    expect(read).toMatchObject({ state: "ambiguous", detail: "different_dates" });
    expect(read.ids).toHaveLength(26);
  });

  it("قراءة غير مكتملة (المخزن ما بيرجّعش صفحات متتابعة) ⇒ ambiguous/incomplete_scan", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    const stuck = makeStore();
    stuck.query = async (collection, options = {}) => {
      if (collection !== "Customers") return [];
      // كل صفحة بترجّع حدّ الصفحة بالكامل، فمافيش صفحة أخيرة — الاكتمال مش مضمون.
      return Array.from({ length: options.limit }, (_, i) => ({ id: `page-${i}`, data: { accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE } }));
    };
    const read = await readAccountCreatedAtDetailed(PHONE, { store: stuck });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "incomplete_scan" });
  });
});
