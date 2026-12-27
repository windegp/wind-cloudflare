// فشل قراءة الربط ≠ «غير مربوط»: القراءة الفاشلة توقف الحفظ بخطأ صريح، ولا
// تحفظ في ملف الهاتف بدل ملف جوجل. و«غير مربوط» الحقيقي يظل يحفظ عادي.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ store: null }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: (...a) => h.store.get(...a), query: (...a) => h.store.query(...a), commit: (...a) => h.store.commit(...a),
  },
  OrderStoreError: class OrderStoreError extends Error {},
}));

import { readAccountLink } from "@/lib/accountLink";
import { cleanProfile, readProfile, saveProfile } from "@/lib/googleProfile";

const PHONE = "01012345678";
const SUB = "1234567890";

function makeStore({ failGet = false } = {}) {
  const docs = new Map();
  const store = {
    docs,
    commits: 0,
    get: async (collection, id) => {
      if (failGet) throw Object.assign(new Error("firestore unavailable"), { code: "UNAVAILABLE" });
      const row = docs.get(`${collection}/${id}`);
      return row ? { data: { ...row }, version: 1 } : null;
    },
    query: async () => [],
    commit: async (writes) => {
      store.commits += 1;
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        docs.set(key, write.merge ? { ...(docs.get(key) || {}), ...write.data } : { ...write.data });
      }
    },
  };
  return store;
}

let store;
beforeEach(() => { store = makeStore(); h.store = store; });

describe("قراءة الربط", () => {
  it("قراءة ناجحة بلا ربط: unlinked", async () => {
    expect(await readAccountLink({ phone: PHONE }, { store })).toMatchObject({ linked: false, status: "unlinked" });
  });

  it("قراءة فاشلة: unavailable ومعاها رمز الخطأ", async () => {
    h.store = makeStore({ failGet: true });
    expect(await readAccountLink({ phone: PHONE }, { store: h.store }))
      .toMatchObject({ linked: false, status: "unavailable", error: "UNAVAILABLE" });
  });
});

describe("الحفظ عند فشل قراءة الربط", () => {
  it("saveProfile يتوقف بخطأ link_unavailable وبلا أي كتابة", async () => {
    h.store = makeStore({ failGet: true });
    const session = { method: "phone", phone: PHONE };
    await expect(saveProfile(session, cleanProfile({ firstName: "إسلام", phone: PHONE }), { store: h.store }))
      .rejects.toMatchObject({ code: "link_unavailable" });
    expect(h.store.commits).toBe(0);
    expect(h.store.docs.size).toBe(0);
  });

  it("readProfile ما يرجّعش ملفًا مجهول الحالة", async () => {
    h.store = makeStore({ failGet: true });
    await expect(readProfile({ method: "phone", phone: PHONE }, { store: h.store }))
      .rejects.toMatchObject({ code: "link_unavailable" });
  });

  it("«غير مربوط» الحقيقي: الحفظ يكمل ويكتب ملف الهاتف", async () => {
    const session = { method: "phone", phone: PHONE };
    await saveProfile(session, cleanProfile({ firstName: "إسلام", phone: PHONE }), { store });
    expect(store.commits).toBeGreaterThan(0);
    expect(store.docs.has(`WindAccountPhone/${PHONE}`)).toBe(true);
    expect(store.docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
  });
});
