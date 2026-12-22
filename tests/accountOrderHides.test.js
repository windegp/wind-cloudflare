// ============================================
// 🙈 إخفاء طلب من قائمة العميل: كتابة واحدة، وأثر دائم
// ============================================
//
// يحرس هذا الملف أربعة أشياء:
//   ١) الإخفاء لا يمسّ `Orders` إطلاقًا — لا حذف ولا تعديل.
//   ٢) لا يُخفى طلب ليس لهذا الحساب.
//   ٣) الإخفاء والإظهار يكتبان صفّ تدقيق في نفس الـcommit، فلا إخفاء صامت.
//   ٤) الإخفاء قابل للتراجع: الإظهار يحذف المفتاح من الخريطة ويعود الطلب للقائمة.
import { describe, expect, it } from "vitest";
import { ORDER_HIDES_COLLECTION, listHiddenOrders, readHiddenOrderIds, setOrderHidden } from "../src/lib/accountOrderHides.js";
import { LINK_AUDIT_COLLECTION } from "../src/lib/linkAudit.js";

const PHONE = "01026628476";
const ORDER_ID = "WIND-D-1111-2222-4333-8444-555566667777";

function memoryStore({ order = { Phone: PHONE, "Created at": "2026-12-20 10:00:00" }, hides = null, audit = [], failCommit = false } = {}) {
  const db = new Map();
  if (order) db.set(`Orders/${ORDER_ID}`, { data: order, version: "v-order" });
  if (hides) db.set(`${ORDER_HIDES_COLLECTION}/${PHONE}`, { data: hides, version: "v-hides" });
  audit.forEach((row, i) => db.set(`${LINK_AUDIT_COLLECTION}/${ORDER_ID}.${i + 1}`, { data: row, version: `v-a${i}` }));
  const commits = [];
  return {
    commits,
    async get(collection, id) { return db.get(`${collection}/${id}`) || null; },
    async getData(collection, id) { return db.get(`${collection}/${id}`)?.data ?? null; },
    async query(collection) {
      return [...db.entries()].filter(([k]) => k.startsWith(`${collection}/`))
        .map(([, v]) => ({ id: "x", data: v.data, version: v.version }));
    },
    async commit(writes) {
      commits.push(writes.map((w) => ({ ...w })));
      if (failCommit) throw Object.assign(new Error("commit failed"), { code: "ORDER_WRITE_CONFLICT" });
      for (const w of writes) db.set(`${w.collection}/${w.id}`, { data: w.data, version: "v-new" });
    },
  };
}

const NOW = () => new Date("2026-12-22T20:00:00.000Z");

describe("إخفاء طلب من قائمة العميل", () => {
  it("يكتب مستند الإخفاء وصفّ التدقيق في commit واحد، ولا يمسّ Orders", async () => {
    const store = memoryStore();
    const before = JSON.stringify(await store.getData("Orders", ORDER_ID));
    const result = await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store, now: NOW });

    expect(result).toMatchObject({ hidden: true, changed: true });
    expect(store.commits).toHaveLength(1);
    const writes = store.commits[0];
    expect(writes).toHaveLength(2);
    expect(writes[0].collection).toBe(ORDER_HIDES_COLLECTION);
    expect(writes[0].id).toBe(PHONE);
    expect(writes[0].create).toBe(true);
    expect(Object.keys(writes[0].data.orderIds)).toEqual([ORDER_ID]);
    expect(writes[1].collection).toBe(LINK_AUDIT_COLLECTION);
    expect(writes[1].create).toBe(true);
    expect(writes[1].data).toMatchObject({ action: "hide", orderId: ORDER_ID, accountPhone: PHONE, actorType: "customer", seq: 1, prevHash: "" });
    expect(writes[1].data.hash).toMatch(/^[0-9a-f]{64}$/);
    // الطلب نفسه لم يُكتب في أي كتابة
    expect(writes.some((w) => w.collection === "Orders")).toBe(false);
    expect(JSON.stringify(await store.getData("Orders", ORDER_ID))).toBe(before);
  });

  it("يرفض طلبًا لا يخص هذا الحساب، ولا يكتب شيئًا", async () => {
    const store = memoryStore({ order: { Phone: "01111111111", "Created at": "2026-12-20 10:00:00" } });
    await expect(setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store, now: NOW }))
      .rejects.toMatchObject({ code: "ORDER_NOT_YOURS", status: 403 });
    expect(store.commits).toHaveLength(0);
  });

  it("يرفض طلبًا غير موجود أو رقم طلب تالف", async () => {
    await expect(setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store: memoryStore({ order: null }), now: NOW }))
      .rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await expect(setOrderHidden({ phone: PHONE, orderId: "not-an-order", hidden: true }, { store: memoryStore(), now: NOW }))
      .rejects.toMatchObject({ code: "INVALID_ORDER_ID" });
  });

  it("الإخفاء مرة ثانية لا يكتب شيئًا (idempotent)", async () => {
    const store = memoryStore({ hides: { schemaVersion: 1, accountPhone: PHONE, orderIds: { [ORDER_ID]: { at: "x" } } } });
    const result = await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store, now: NOW });
    expect(result).toMatchObject({ hidden: true, replay: true, changed: false });
    expect(store.commits).toHaveLength(0);
  });

  it("الإظهار يحذف المفتاح، ويكتب صفّ تدقيق unhide بالشرط المسبق للمستند", async () => {
    const store = memoryStore({
      hides: { schemaVersion: 1, accountPhone: PHONE, orderIds: { [ORDER_ID]: { at: "2026-12-22T19:00:00.000Z" }, OTHER: { at: "x" } } },
    });
    const result = await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: false }, { store, now: NOW });
    expect(result).toMatchObject({ hidden: false, changed: true });
    const writes = store.commits[0];
    expect(writes[0].version).toBe("v-hides");
    expect(Object.keys(writes[0].data.orderIds)).toEqual(["OTHER"]);
    expect(writes[1].data.action).toBe("unhide");
  });

  it("فشل الـcommit لا يترك إخفاءً ولا أثرًا", async () => {
    const store = memoryStore({ failCommit: true });
    await expect(setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: true }, { store, now: NOW })).rejects.toThrow();
    expect(await store.getData(ORDER_HIDES_COLLECTION, PHONE)).toBeNull();
    expect(await store.getData(LINK_AUDIT_COLLECTION, `${ORDER_ID}.000001`)).toBeNull();
  });
});

describe("قراءة المخفي", () => {
  it("تُرجع مجموعة معرّفات، وفارغة لمن لا مستند له", async () => {
    const withHides = memoryStore({ hides: { orderIds: { A: { at: "x" }, B: { at: "y" } } } });
    expect([...(await readHiddenOrderIds(PHONE, { store: withHides }))].sort()).toEqual(["A", "B"]);
    expect((await readHiddenOrderIds(PHONE, { store: memoryStore() })).size).toBe(0);
    expect((await readHiddenOrderIds("", { store: withHides })).size).toBe(0);
  });
});

describe("إظهار طلب مخفي (unhide)", () => {
  it("يعيد الطلب إلى القائمة، ويكتب صفّ تدقيق unhide في نفس الـcommit", async () => {
    const store = memoryStore({ hides: { schemaVersion: 1, accountPhone: PHONE, orderIds: { [ORDER_ID]: { at: "2026-12-22T19:00:00.000Z" } } } });
    const result = await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: false }, { store, now: NOW });
    expect(result).toMatchObject({ hidden: false, replay: false, changed: true });
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0][1].data).toMatchObject({ action: "unhide", accountPhone: PHONE, actorType: "customer" });
    expect((await readHiddenOrderIds(PHONE, { store })).size).toBe(0);
  });

  it("إظهار طلب لم يُخفَ قط: لا كتابة، ونتيجة replay", async () => {
    const store = memoryStore();
    const result = await setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: false }, { store, now: NOW });
    expect(result).toMatchObject({ hidden: false, replay: true, changed: false });
    expect(store.commits).toHaveLength(0);
  });

  it("إظهار طلب ليس لهذا الحساب يُرفض بلا كتابة", async () => {
    const store = memoryStore({
      order: { Phone: "01111111111", "Created at": "2026-12-20 10:00:00" },
      hides: { schemaVersion: 1, accountPhone: PHONE, orderIds: { [ORDER_ID]: { at: "x" } } },
    });
    await expect(setOrderHidden({ phone: PHONE, orderId: ORDER_ID, hidden: false }, { store, now: NOW }))
      .rejects.toMatchObject({ code: "ORDER_NOT_YOURS", status: 403 });
    expect(store.commits).toHaveLength(0);
  });

  it("قسم الطلبات المخفية: يعتّم الأقدم من الحساب ويتخطى المعرّفات المفقودة", async () => {
    const store = memoryStore({ hides: { orderIds: { [ORDER_ID]: { at: "x" }, GONE: { at: "y" } } } });
    const rows = await listHiddenOrders({ phone: PHONE, accountCreatedAt: "2026-12-21T00:00:00.000Z", store });
    expect(rows.map((r) => r.id)).toEqual([ORDER_ID]);
    expect(rows[0].masked).toBe(true);
    expect(rows[0].orderNumber).toBeNull();
  });
});
