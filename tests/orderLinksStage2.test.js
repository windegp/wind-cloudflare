// ============================================
// المرحلة ٢ — ربط الطلبات: الرابط والأثر في كتابة واحدة
// ============================================
//
// هذه الاختبارات تحرس ثلاثة أشياء لا يجوز أن تنكسر:
//   ١) `linkOrder` تُصدر commit واحدًا فيه كتابة الرابط وصفّ التدقيق معًا،
//      وكل كتابة في السجل `create: true` (لا update، لا delete).
//   ٢) الحدّ الزمني «ب»: الربط التلقائي لا يمسّ طلبًا أقدم من إنشاء الحساب.
//   ٣) فكّ الربط كتابة حالة لا حذف، والسلسلة تكتشف أي عبث.
import { describe, expect, it } from "vitest";
import {
  LINK_AUDIT_COLLECTION,
  ORDER_LINKS_COLLECTION,
  appendLinkAudit,
  verifyAuditChain,
  auditHash,
  normalizeAuditRow,
} from "../src/lib/linkAudit.js";
import { linkOrder, unlinkOrder, OrderLinkError } from "../src/lib/orderLinks.js";

const ORDER_ID = "WIND-D-2026-0001";
const PHONE = "01026628476";
const ORDER_AT = "2026-12-20T10:00:00.000Z";
const ACCOUNT_AT = "2026-12-19T09:00:00.000Z"; // الحساب أقدم من الطلب ⇒ داخل النافذة

/** مخزن وهمي: commit يكتب كل الكتابات أو يرمي قبل أن يكتب شيئًا. */
function memoryStore({ order = {}, customer = {}, audit = [], link = null, failCommit = false } = {}) {
  const db = new Map();
  const key = (collection, id) => `${collection}/${id}`;
  if (Object.keys(order).length) db.set(key("Orders", ORDER_ID), { data: order, version: "v-order" });
  if (Object.keys(customer).length) db.set(key("Customers", PHONE), { data: customer, version: "v-cust" });
  if (link) db.set(key(ORDER_LINKS_COLLECTION, ORDER_ID), { data: link, version: "v-link" });
  audit.forEach((row, index) => db.set(key(LINK_AUDIT_COLLECTION, `${ORDER_ID}.${index + 1}`), { data: row, version: `v-a${index}` }));
  const commits = [];
  return {
    commits,
    async getData(collection, id) {
      const found = db.get(key(collection, id));
      return found ? found.data : null;
    },
    async get(collection, id) {
      return db.get(key(collection, id)) || null;
    },
    async query(collection) {
      return [...db.entries()]
        .filter(([k]) => k.startsWith(`${collection}/`))
        .map(([, value]) => ({ id: "x", data: value.data, version: value.version }));
    },
    async commit(writes) {
      commits.push(writes.map((write) => ({ ...write })));
      if (failCommit) throw Object.assign(new Error("commit failed"), { code: "ORDER_WRITE_CONFLICT" });
      for (const write of writes) {
        db.set(key(write.collection, write.id), { data: write.data, version: "v-new" });
      }
    },
  };
}

const baseOrder = { Phone: PHONE, "Created at": "2026-12-20 12:00:00", "Order Number": 1852 };

describe("المرحلة ٢ — ربط الطلب والأثر في commit واحد", () => {
  it("commit واحد فقط، وفيه كتابة الرابط وصفّ التدقيق معًا", async () => {
    const store = memoryStore({ order: baseOrder, customer: { accountCreatedAt: ACCOUNT_AT } });
    const result = await linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, customerId: PHONE, method: "checkout_session", actorType: "customer" },
      { store, now: () => new Date("2026-12-22T17:00:00.000Z") },
    );

    expect(store.commits).toHaveLength(1);
    const writes = store.commits[0];
    expect(writes).toHaveLength(2);
    expect(writes[0].collection).toBe(ORDER_LINKS_COLLECTION);
    expect(writes[0].id).toBe(ORDER_ID);
    expect(writes[0].create).toBe(true);
    expect(writes[0].data.state).toBe("linked");
    expect(writes[0].data.accountPhone).toBe(PHONE);
    expect(writes[1].collection).toBe(LINK_AUDIT_COLLECTION);
    expect(writes[1].create).toBe(true);
    expect(writes[1].data).toMatchObject({
      orderId: ORDER_ID, seq: 1, action: "link", method: "checkout_session",
      actorType: "customer", accountPhone: PHONE, prevHash: "",
    });
    expect(writes[1].data.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.replay).toBe(false);
  });

  it("فشل الـcommit لا يترك رابطًا بلا صف: لا كتابة جزئية", async () => {
    const store = memoryStore({ order: baseOrder, customer: { accountCreatedAt: ACCOUNT_AT }, failCommit: true });
    await expect(linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "checkout_session", actorType: "customer" },
      { store, now: () => new Date("2026-12-22T17:00:00.000Z") },
    )).rejects.toThrow();
    expect(await store.getData(ORDER_LINKS_COLLECTION, ORDER_ID)).toBeNull();
  });

  it("إعادة الربط بنفس الحساب لا تكتب شيئًا", async () => {
    const store = memoryStore({
      order: baseOrder, customer: { accountCreatedAt: ACCOUNT_AT },
      link: { orderId: ORDER_ID, accountPhone: PHONE, state: "linked" },
    });
    const result = await linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "checkout_session", actorType: "customer" },
      { store, now: () => new Date("2026-12-22T17:00:00.000Z") },
    );
    expect(result.replay).toBe(true);
    expect(store.commits).toHaveLength(0);
  });

  it("طلب مرتبط بحساب آخر يُرفض بلا كتابة", async () => {
    const store = memoryStore({
      order: baseOrder, customer: { accountCreatedAt: ACCOUNT_AT },
      link: { orderId: ORDER_ID, accountPhone: "01000000000", state: "linked" },
    });
    await expect(linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "checkout_session", actorType: "customer" },
      { store },
    )).rejects.toMatchObject({ code: "ORDER_ALREADY_LINKED", status: 409 });
    expect(store.commits).toHaveLength(0);
  });
});

describe("المرحلة ٢ — الحدّ الزمني (قرار ب)", () => {
  it("طلب أقدم من إنشاء الحساب يُرفض في الربط التلقائي", async () => {
    const store = memoryStore({
      order: baseOrder,
      customer: { accountCreatedAt: "2026-12-21T09:00:00.000Z" }, // الحساب أحدث من الطلب
    });
    await expect(linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "login_claim", actorType: "customer" },
      { store },
    )).rejects.toMatchObject({ code: "ORDER_BEFORE_ACCOUNT", status: 409 });
    expect(store.commits).toHaveLength(0);
  });

  it("نفس الطلب يُربط بمطالبة صريحة برقم الطلب", async () => {
    const store = memoryStore({
      order: baseOrder,
      customer: { accountCreatedAt: "2026-12-21T09:00:00.000Z" },
    });
    const result = await linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "order_number_claim", actorType: "customer" },
      { store, now: () => new Date("2026-12-22T17:00:00.000Z") },
    );
    expect(result.linked).toBe(true);
    expect(store.commits[0][1].data.method).toBe("order_number_claim");
  });

  it("الربط اليدوي للموظف بسبب مكتوب مسموح للطلب القديم", async () => {
    const store = memoryStore({
      order: baseOrder,
      customer: { accountCreatedAt: "2026-12-21T09:00:00.000Z" },
    });
    const result = await linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "admin_manual", actorType: "admin", actorId: "uid-1", reason: "طلب العميل" },
      { store, now: () => new Date("2026-12-22T17:00:00.000Z") },
    );
    expect(result.linked).toBe(true);
    expect(store.commits[0][1].data.actorId).toBe("uid-1");
  });

  it("هاتف الطلب لا يطابق الحساب ⇒ رفض", async () => {
    const store = memoryStore({ order: { ...baseOrder, Phone: "01111111111" }, customer: { accountCreatedAt: ACCOUNT_AT } });
    await expect(linkOrder(
      { orderId: ORDER_ID, accountPhone: PHONE, method: "admin_manual", actorType: "admin", actorId: "uid-1", reason: "x" },
      { store },
    )).rejects.toMatchObject({ code: "ORDER_PHONE_MISMATCH" });
    expect(store.commits).toHaveLength(0);
  });
});

describe("المرحلة ٢ — فكّ الربط والسلسلة", () => {
  it("فكّ الربط كتابة حالة + صف تدقيق، وليس حذفًا", async () => {
    const store = memoryStore({
      order: baseOrder,
      customer: { accountCreatedAt: ACCOUNT_AT },
      link: { orderId: ORDER_ID, accountPhone: PHONE, customerId: PHONE, state: "linked", orderCreatedAt: ORDER_AT },
    });
    const result = await unlinkOrder(
      { orderId: ORDER_ID, actorType: "admin", actorId: "uid-1", reason: "رقم أُعيد استخدامه" },
      { store, now: () => new Date("2026-12-22T18:00:00.000Z") },
    );
    expect(store.commits).toHaveLength(1);
    const writes = store.commits[0];
    expect(writes).toHaveLength(2);
    expect(writes[0].data).toEqual({ state: "unlinked", updatedAt: "2026-12-22T18:00:00.000Z" });
    expect(writes[0].version).toBe("v-link");
    expect(writes[1].data).toMatchObject({ action: "unlink", previousAccountPhone: PHONE, accountPhone: "" });
    expect(result.linked).toBe(false);
  });

  it("فكّ الربط بلا سبب يُرفض", async () => {
    const store = memoryStore({ order: baseOrder, link: { orderId: ORDER_ID, accountPhone: PHONE, state: "linked" } });
    await expect(unlinkOrder({ orderId: ORDER_ID, actorType: "admin", actorId: "uid-1" }, { store }))
      .rejects.toMatchObject({ code: "UNLINK_REASON_REQUIRED" });
  });

  it("السلسلة تُبنى وتُتحقق، وتكشف تعديل صف في المنتصف", async () => {
    const writes = [];
    const first = await appendLinkAudit(writes, {
      orderId: ORDER_ID, seq: 1, action: "link", method: "admin_manual", actorType: "admin",
      actorId: "uid-1", accountPhone: PHONE, at: "2026-12-22T10:00:00.000Z", reason: "أ",
    });
    const second = await appendLinkAudit(writes, {
      orderId: ORDER_ID, seq: 2, action: "unlink", method: "admin_manual", actorType: "admin",
      actorId: "uid-1", accountPhone: "", previousAccountPhone: PHONE,
      at: "2026-12-22T11:00:00.000Z", reason: "ب", prevHash: first.hash,
    });

    expect(writes.every((write) => write.create === true)).toBe(true);
    expect(writes.map((write) => write.collection)).toEqual([LINK_AUDIT_COLLECTION, LINK_AUDIT_COLLECTION]);
    const ok = await verifyAuditChain([first, second]);
    expect(ok.ok).toBe(true);
    expect(ok.count).toBe(2);

    const tampered = { ...second, reason: "سبب مختلف" };
    const broken = await verifyAuditChain([first, tampered]);
    expect(broken.ok).toBe(false);
    expect(broken.brokenAt).toBe(2);
    expect(broken.reason).toBe("HASH_MISMATCH");
  });

  it("لا فراغ في التسلسل: صف ثانٍ بلا سابقه مكسور", async () => {
    const row = normalizeAuditRow({
      orderId: ORDER_ID, seq: 2, action: "link", method: "admin_manual", actorType: "admin",
      accountPhone: PHONE, at: "2026-12-22T10:00:00.000Z",
    });
    const withHash = { ...row, hash: await auditHash(row) };
    const result = await verifyAuditChain([withHash]);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("SEQ_GAP");
  });

  it("الوحدة الوحيدة للسجل لا تُنتج update أو delete", async () => {
    const writes = [];
    await appendLinkAudit(writes, {
      orderId: ORDER_ID, seq: 1, action: "link", method: "backfill", actorType: "system",
      accountPhone: PHONE, at: "2026-12-22T10:00:00.000Z",
    });
    expect(writes[0].create).toBe(true);
    expect(writes[0].version).toBeUndefined();
    expect(writes[0].merge).toBeUndefined();
  });

  it("OrderLinkError يحمل رمزًا وحالة صريحة", () => {
    const error = new OrderLinkError("ORDER_NOT_FOUND", 404, "لا يوجد طلب");
    expect(error.status).toBe(404);
    expect(error.code).toBe("ORDER_NOT_FOUND");
  });
});
