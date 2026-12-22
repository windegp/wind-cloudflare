// الإخفاء يُكتب بمسار حقيقي ويُقرأ بقارئ حقيقي، على مخزن في الذاكرة.
// الغرض: ألّا يمرّ تعارض في اسم المجموعة أو مفتاح المستند بين الكاتب والقارئ.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { ORDER_HIDES_COLLECTION, readHiddenOrderIds, setOrderHidden } from "@/lib/accountOrderHides";

const PHONE = "01026628476";
const ORDER_ID = "WIND-1862ABCDEF12";

function memoryStore(seed = {}) {
  const docs = new Map(Object.entries(seed).map(([key, value]) => [key, { data: value.data, version: "v1" }]));
  return {
    docs,
    async get(collection, id) {
      return docs.get(`${collection}/${id}`) || null;
    },
    async getData(collection, id) {
      return docs.get(`${collection}/${id}`)?.data || null;
    },
    async query() {
      return [];
    },
    async commit(writes) {
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        const previous = docs.get(key);
        docs.set(key, { data: { ...(previous?.data || {}), ...write.data }, version: "v2" });
      }
      return {};
    },
  };
}

describe("دورة الإخفاء: كتابة بالمسار الحقيقي وقراءة بالقارئ الحقيقي", () => {
  it("الإخفاء يُقرأ بعد كتابته — نفس المجموعة ونفس المفتاح", async () => {
    const store = memoryStore({
      [`Orders/${ORDER_ID}`]: { data: { Phone: PHONE, "Created at": "2026-12-21 09:00:00" } },
    });
    await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store });
    expect(store.docs.has(`${ORDER_HIDES_COLLECTION}/${PHONE}`)).toBe(true);
    expect([...(await readHiddenOrderIds(PHONE, { store }))]).toEqual([ORDER_ID]);
  });

  it("الإظهار يزيل المعرّف من نفس المستند", async () => {
    const store = memoryStore({
      [`Orders/${ORDER_ID}`]: { data: { Phone: PHONE, "Created at": "2026-12-21 09:00:00" } },
    });
    await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store });
    await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: false }, { store });
    expect([...(await readHiddenOrderIds(PHONE, { store }))]).toEqual([]);
  });

  it("رقم بصيغة دولية في الجلسة يقرأ مستند الإخفاء نفسه", async () => {
    const store = memoryStore({
      [`Orders/${ORDER_ID}`]: { data: { Phone: PHONE, "Created at": "2026-12-21 09:00:00" } },
    });
    await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store });
    expect([...(await readHiddenOrderIds("+201026628476", { store }))]).toEqual([ORDER_ID]);
  });
});
