// اختبارات ربط حساب Google بحساب الهاتف: الكتابة الذرّية على مستندين، ورفض
// الربط الثاني، والدمج بلا مسح، ووصل الطلبات بلا تكرار.
import { describe, expect, it } from "vitest";
import { linkAccounts, readAccountLink, LINK_ERROR, GOOGLE_PROFILES, PHONE_PROFILES } from "@/lib/accountLink";
import { mergeOrderRows } from "@/lib/accountOrders";

const SUB = "109876543210987654321";
const OTHER_SUB = "111222333444555666777";
const PHONE = "01026628476";
const OTHER_PHONE = "01111111111";

class FakeStore {
  constructor(docs = {}) {
    this.docs = new Map();
    this.counter = 0;
    this.commits = 0;
    for (const [path, data] of Object.entries(docs)) this.write(path, data);
  }
  write(path, data) { this.counter += 1; this.docs.set(path, { data: { ...data }, version: `v${this.counter}` }); }
  async get(collection, id) {
    const row = this.docs.get(`${collection}/${id}`);
    return row ? { id, version: row.version, data: { ...row.data } } : null;
  }
  async commit(writes) {
    // كل الشروط تُفحص قبل أي كتابة: لا نصف ربط.
    for (const write of writes) {
      const row = this.docs.get(`${write.collection}/${write.id}`);
      if (write.create && row) throw Object.assign(new Error("exists"), { code: "ORDER_WRITE_CONFLICT" });
      if (write.version && (!row || row.version !== write.version)) {
        throw Object.assign(new Error("version"), { code: "ORDER_WRITE_CONFLICT" });
      }
    }
    this.commits += 1;
    for (const write of writes) {
      const key = `${write.collection}/${write.id}`;
      const current = this.docs.get(key)?.data || {};
      this.write(key, write.merge ? { ...current, ...write.data } : { ...write.data });
    }
  }
  async query() { return []; }
}

const googleDoc = (data = {}) => ({ [`${GOOGLE_PROFILES}/${SUB}`]: { email: "a@example.com", ...data } });
const phoneDoc = (data = {}) => ({ [`${PHONE_PROFILES}/${PHONE}`]: { phone: PHONE, ...data } });

describe("linkAccounts", () => {
  it("links a Google account to a confirmed phone in one commit", async () => {
    const store = new FakeStore({ ...googleDoc(), ...phoneDoc() });
    const result = await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    expect(result).toMatchObject({ ok: true, replay: false });
    expect(store.commits).toBe(1);
    expect((await store.get(GOOGLE_PROFILES, SUB)).data.verifiedPhone).toBe(PHONE);
    expect((await store.get(PHONE_PROFILES, PHONE)).data.googleSub).toBe(SUB);
  });

  it("resolves the link for both session types", async () => {
    const store = new FakeStore({ ...googleDoc(), ...phoneDoc() });
    await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    expect(await readAccountLink({ googleSub: SUB }, { store }))
      .toEqual({ googleSub: SUB, phone: PHONE, linked: true, status: "linked" });
    expect(await readAccountLink({ phone: PHONE }, { store }))
      .toEqual({ googleSub: SUB, phone: PHONE, linked: true, status: "linked" });
  });

  it("refuses a phone already linked to another Google account", async () => {
    const store = new FakeStore({ ...googleDoc(), ...phoneDoc({ googleSub: OTHER_SUB }) });
    const result = await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    expect(result).toEqual({ ok: false, error: LINK_ERROR.PHONE_TAKEN });
    expect(store.commits).toBe(0);
    expect((await store.get(GOOGLE_PROFILES, SUB)).data.verifiedPhone).toBeUndefined();
  });

  it("refuses a Google account already linked to another phone", async () => {
    const store = new FakeStore({ ...googleDoc({ verifiedPhone: OTHER_PHONE }), ...phoneDoc() });
    const result = await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    expect(result).toEqual({ ok: false, error: LINK_ERROR.GOOGLE_TAKEN });
    expect((await store.get(PHONE_PROFILES, PHONE)).data.googleSub).toBeUndefined();
  });

  it("refuses a link without proof from both sides", async () => {
    const store = new FakeStore({ ...googleDoc(), ...phoneDoc() });
    expect(await linkAccounts({ googleSub: "", phone: PHONE, store }))
      .toEqual({ ok: false, error: LINK_ERROR.INVALID });
    expect(await linkAccounts({ googleSub: SUB, phone: "12345", store }))
      .toEqual({ ok: false, error: LINK_ERROR.INVALID });
    expect(store.commits).toBe(0);
  });

  it("is idempotent for the same pair", async () => {
    const store = new FakeStore({ ...googleDoc(), ...phoneDoc() });
    await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    const again = await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 2000 });
    expect(again).toMatchObject({ ok: true, replay: true });
    expect(store.commits).toBe(1);
  });

  it("lets exactly one of two concurrent requests win the number", async () => {
    // طلبان متزامنان: كلاهما يقرأ قبل أن يكتب أحدهما — شرط النسخة على المستندين
    // في الـcommit نفسه هو ما يمنع ربط رقم واحد بحسابين.
    const store = new FakeStore({
      [`${GOOGLE_PROFILES}/${SUB}`]: { email: "a@example.com" },
      [`${GOOGLE_PROFILES}/${OTHER_SUB}`]: { email: "b@example.com" },
      ...phoneDoc(),
    });
    const [first, second] = await Promise.all([
      linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 }),
      linkAccounts({ googleSub: OTHER_SUB, phone: PHONE, store, now: 1000 }),
    ]);
    const results = [first, second];
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    const winner = results.find((result) => result.ok);
    const linkedSub = (await store.get(PHONE_PROFILES, PHONE)).data.googleSub;
    expect([SUB, OTHER_SUB]).toContain(linkedSub);
    expect(winner.ok).toBe(true);
    // المستند الخاسر لم يُكتب له رقم مؤكد.
    const loserSub = linkedSub === SUB ? OTHER_SUB : SUB;
    expect((await store.get(GOOGLE_PROFILES, loserSub)).data.verifiedPhone).toBeUndefined();
  });

  it("merges non-empty phone fields and keeps the newer value", async () => {
    const store = new FakeStore({
      [`${GOOGLE_PROFILES}/${SUB}`]: { email: "a@example.com", firstName: "إسلام", updatedAt: 900 },
      [`${PHONE_PROFILES}/${PHONE}`]: { phone: PHONE, firstName: "قديم", city: "القاهرة", address: "شارع ١", updatedAt: 800 },
    });
    await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    const merged = (await store.get(GOOGLE_PROFILES, SUB)).data;
    // جوجل أحدث: اسمه يبقى؛ والحقول الفارغة عنده تُملأ من الهاتف.
    expect(merged.firstName).toBe("إسلام");
    expect(merged.city).toBe("القاهرة");
    expect(merged.address).toBe("شارع ١");
    expect(merged.email).toBe("a@example.com");
    expect(merged.verifiedPhone).toBe(PHONE);
  });

  it("keeps the verified Google email when the phone profile has a typed one", async () => {
    // إيميل حساب الرقم مكتوب بلا تأكيد، وإيميل جوجل مؤكد ومعرّف بطاقة الأدمن.
    const store = new FakeStore({
      [`${GOOGLE_PROFILES}/${SUB}`]: { email: "verified@example.com", updatedAt: 100 },
      [`${PHONE_PROFILES}/${PHONE}`]: { phone: PHONE, email: "typed@example.com", updatedAt: 900 },
    });
    await linkAccounts({ googleSub: SUB, phone: PHONE, store, now: 1000 });
    expect((await store.get(GOOGLE_PROFILES, SUB)).data.email).toBe("verified@example.com");
  });

  it("does not report a link before one exists", async () => {
    const store = new FakeStore({ ...googleDoc(), ...phoneDoc() });
    expect(await readAccountLink({ googleSub: SUB }, { store }))
      .toEqual({ googleSub: SUB, phone: null, linked: false, status: "unlinked" });
    expect(await readAccountLink({ phone: PHONE }, { store }))
      .toEqual({ googleSub: null, phone: PHONE, linked: false, status: "unlinked" });
  });

  it("تعذّر قراءة الربط: حالة مجهولة، مش «غير مربوط»", async () => {
    // الفرق جوهري: «غير مربوط» بيسمح بالحفظ في ملف الهاتف، و«مجهولة» لازم توقف.
    const store = new FakeStore({ ...googleDoc() });
    store.get = async () => { throw Object.assign(new Error("boom"), { code: "UNAVAILABLE" }); };
    expect(await readAccountLink({ googleSub: SUB }, { store }))
      .toMatchObject({ linked: false, status: "unavailable", error: "UNAVAILABLE" });
    expect(await readAccountLink({ phone: PHONE }, { store }))
      .toMatchObject({ linked: false, status: "unavailable" });
  });
});

describe("mergeOrderRows", () => {
  it("adds the second list without duplicating shared orders", () => {
    const merged = mergeOrderRows([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]);
    expect(merged.map((row) => row.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps the primary row when both lists have the same order", () => {
    const merged = mergeOrderRows([{ id: "a", masked: true }], [{ id: "a", masked: false }]);
    expect(merged).toEqual([{ id: "a", masked: true }]);
  });
});
