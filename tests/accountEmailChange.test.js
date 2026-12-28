// تغيير البريد: التحقق أولًا، ثم نقل الهوية مرة واحدة، والطلبات القديمة تفضل.
import { describe, expect, it } from "vitest";
import { applyEmailChange, isEmailFree, readAccountEmails } from "@/lib/accountEmailChange";
import { CREDENTIALS_COLLECTION, PHONE_INDEX_COLLECTION, PROFILES_COLLECTION } from "@/lib/accountCredentials";
import { EXTRAS_COLLECTION } from "@/lib/accountProfileExtras";
import { EMAIL_ALIASES_COLLECTION } from "@/lib/accountEmailChange";

function makeStore(seed = {}) {
  const docs = new Map(Object.entries(seed).map(([key, data]) => [key, { data, version: 1 }]));
  return {
    docs,
    commits: [],
    async get(collection, id) { return docs.get(`${collection}/${id}`) || null; },
    async commit(writes) {
      this.commits.push(writes);
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        if (write.delete) { docs.delete(key); continue; }
        const current = docs.get(key);
        docs.set(key, { data: write.merge && current ? { ...current.data, ...write.data } : { ...write.data }, version: (current?.version || 0) + 1 });
      }
      return { ok: true };
    },
  };
}

const OLD = "old@example.com";
const NEW = "new@example.com";

describe("توفر البريد", () => {
  it("بريد فاضي متاح", async () => {
    expect(await isEmailFree(NEW, { store: makeStore() })).toBe(true);
  });

  it("بريد عليه حساب مش متاح", async () => {
    const store = makeStore({ [`${CREDENTIALS_COLLECTION}/${NEW}`]: { email: NEW } });
    expect(await isEmailFree(NEW, { store })).toBe(false);
  });

  it("بريد مسجَّل كاسم قديم مش متاح", async () => {
    const store = makeStore({ [`${EMAIL_ALIASES_COLLECTION}/${NEW}`]: { emails: [NEW] } });
    expect(await isEmailFree(NEW, { store })).toBe(false);
  });
});

describe("نقل الهوية", () => {
  const seed = () => makeStore({
    [`${CREDENTIALS_COLLECTION}/${OLD}`]: { email: OLD, phone: "01055351494", password: { hash: "x" }, emailVerifiedAt: 1 },
    [`${PROFILES_COLLECTION}/${OLD}`]: { email: OLD, firstName: "دعاء" },
    [`${EXTRAS_COLLECTION}/${OLD}`]: { addresses: [{ id: "addr-1", address: "شارع", city: "القاهرة", governorate: "القاهرة", isDefault: true }], marketing: { email: "yes", whatsapp: "no" } },
    [`${PHONE_INDEX_COLLECTION}/01055351494`]: { accountId: OLD },
  });

  it("كل المستندات بتتنقل في commit واحد", async () => {
    const store = seed();
    const result = await applyEmailChange({ fromEmail: OLD, toEmail: NEW, store });
    expect(result.ok).toBe(true);
    expect(store.commits).toHaveLength(1);
    expect(await store.get(CREDENTIALS_COLLECTION, OLD)).toBe(null);
    expect((await store.get(CREDENTIALS_COLLECTION, NEW)).data.email).toBe(NEW);
    expect((await store.get(PROFILES_COLLECTION, NEW)).data.firstName).toBe("دعاء");
    expect((await store.get(EXTRAS_COLLECTION, NEW)).data.marketing.email).toBe("yes");
    expect((await store.get(EXTRAS_COLLECTION, OLD))).toBe(null);
    expect((await store.get(PHONE_INDEX_COLLECTION, "01055351494")).data.accountId).toBe(NEW);
  });

  it("الطلبات القديمة بتفضل مقروءة بالاسم القديم", async () => {
    const store = seed();
    await applyEmailChange({ fromEmail: OLD, toEmail: NEW, store });
    const emails = await readAccountEmails(NEW, { store });
    expect(emails).toEqual([NEW, OLD]);
  });

  it("بريد مستخدم عند حساب تاني: مفيش أي كتابة", async () => {
    const store = seed();
    await store.commit([{ collection: CREDENTIALS_COLLECTION, id: "other@example.com", create: true, data: { email: "other@example.com" } }]);
    store.commits.length = 0;
    const result = await applyEmailChange({ fromEmail: OLD, toEmail: "other@example.com", store });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("email_in_use");
    expect(store.commits).toHaveLength(0);
    expect(await store.get(CREDENTIALS_COLLECTION, OLD)).toBeTruthy();
  });

  it("نفس البريد مرفوض", async () => {
    const result = await applyEmailChange({ fromEmail: OLD, toEmail: OLD, store: seed() });
    expect(result.error).toBe("same_email");
  });

  it("بريد غير صالح مرفوض قبل أي كتابة", async () => {
    const store = seed();
    const result = await applyEmailChange({ fromEmail: OLD, toEmail: "not-an-email", store });
    expect(result.error).toBe("invalid_email");
    expect(store.commits).toHaveLength(0);
  });
});
