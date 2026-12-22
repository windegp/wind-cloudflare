// ============================================
// 🙈 إخفاء طلب من قائمة العميل — لا حذف، ولا لمس للطلب
// ============================================
//
// العميل يريد أن يختفي طلب من قائمته. الطلب نفسه **لا يُمسّ**: لا حذف، ولا
// تعديل حالة، ولا كتابة على `Orders`. ما يُكتب شيء واحد صغير:
//
//   WindAccountOrderHides/{accountPhone}
//   { schemaVersion: 1, accountPhone, orderIds: { "WIND-D-…": { at } }, updatedAt }
//
// لماذا مستند واحد لكل حساب: الإخفاء **خاصية عرض لحساب**، لا خاصية للطلب.
// لو خُزّن على `WindOrderLinks/{orderId}` لضاع الإخفاء عند فكّ الربط وإعادة
// الربط، ولما أمكن إخفاء طلب لا يوجد له رابط بعد (وهو حال الطلبات القديمة).
// ومع مستند لكل حساب يصير التراجع بسيطًا: حذف المفتاح من الخريطة.
//
// ولماذا لا مصفوفة كبيرة: الخريطة تكبر بمقدار معرّف لكل طلب مخفي (نحو ٤٠
// بايتًا للطلب)، فحدّ 1MiB يتسع لعشرات الآلاف. عمليًا: حساب بـ٢٠٠ طلب مخفي
// = ٨ كيلوبايت.
//
// كل إخفاء أو إظهار يكتب **صفًّا في سجل التدقيق** في نفس الـcommit، فلا إخفاء
// صامت: من ينظر في `WindLinkAudit` يرى من أخفى ماذا ومتى.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { appendLinkAudit } from "@/lib/linkAudit";
import { readAuditHead } from "@/lib/orderLinks";
import { parseOrderTime } from "@/lib/accountOrders";

export const ORDER_HIDES_COLLECTION = "WindAccountOrderHides";
const ORDERS_COLLECTION = "Orders";
const ORDER_ID_PATTERN = /^WIND-[A-Za-z0-9-]{8,100}$/;

export class OrderHideError extends Error {
  constructor(code, status, message) {
    super(message || code);
    this.code = code;
    this.status = status || 400;
  }
}
const fail = (code, status, message) => { throw new OrderHideError(code, status, message); };

/** مجموعة معرّفات الطلبات المخفية لهذا الحساب. قراءة واحدة لكل صفحة. */
export async function readHiddenOrderIds(phone, { store = serverOrderStore } = {}) {
  const accountPhone = normalizeAccountPhone(phone);
  if (!accountPhone) return new Set();
  const record = await store.get(ORDER_HIDES_COLLECTION, accountPhone).catch(() => null);
  const orderIds = record?.data?.orderIds;
  return new Set(orderIds && typeof orderIds === "object" ? Object.keys(orderIds) : []);
}

/**
 * إخفاء أو إظهار طلب لحساب.
 * يتحقق أولًا أن الطلب يخص هذا الهاتف فعلًا (من `Orders` لا من الواجهة)،
 * ثم يكتب مستند الإخفاء وصفّ التدقيق في commit واحد.
 */
export async function setOrderHidden(
  { phone, orderId, hidden, actorType = "customer", actorId = "", reason = "" },
  { store = serverOrderStore, now = () => new Date() } = {},
) {
  const accountPhone = normalizeAccountPhone(phone);
  if (!accountPhone) fail("INVALID_ACCOUNT_PHONE", 400, "رقم الحساب غير صالح.");
  const id = String(orderId || "").trim();
  if (!ORDER_ID_PATTERN.test(id)) fail("INVALID_ORDER_ID", 400, "رقم الطلب غير صالح.");
  if (typeof hidden !== "boolean") fail("INVALID_HIDE_ACTION", 400);

  // ملكية الطلب تُقرأ من `Orders`، لا تُصدَّق من المتصفح.
  const order = await store.getData(ORDERS_COLLECTION, id).catch(() => null);
  if (!order) fail("ORDER_NOT_FOUND", 404, "لا يوجد طلب بهذا الرقم.");
  if (normalizeAccountPhone(order.Phone) !== accountPhone) {
    fail("ORDER_NOT_YOURS", 403, "هذا الطلب غير مرتبط بحسابك.");
  }

  const at = (typeof now === "function" ? now() : now).toISOString();
  const existing = await store.get(ORDER_HIDES_COLLECTION, accountPhone).catch(() => null);
  const current = existing?.data?.orderIds && typeof existing.data.orderIds === "object"
    ? { ...existing.data.orderIds }
    : {};
  const alreadyHidden = Object.hasOwn(current, id);
  if (hidden === alreadyHidden) {
    return { hidden: alreadyHidden, replay: true, changed: false };
  }
  if (hidden) current[id] = { at };
  else delete current[id];

  const writes = [existing
    ? {
      collection: ORDER_HIDES_COLLECTION,
      id: accountPhone,
      version: existing.version,
      data: { schemaVersion: 1, accountPhone, orderIds: current, updatedAt: at },
    }
    : {
      collection: ORDER_HIDES_COLLECTION,
      id: accountPhone,
      create: true,
      data: { schemaVersion: 1, accountPhone, orderIds: current, updatedAt: at },
    }];

  const head = await readAuditHead(id, { store });
  const audit = await appendLinkAudit(writes, {
    orderId: id,
    seq: head.seq,
    action: hidden ? "hide" : "unhide",
    method: "admin_manual",
    actorType,
    actorId,
    accountPhone,
    previousAccountPhone: accountPhone,
    customerId: accountPhone,
    at,
    orderCreatedAt: String(order?.["Created at"] || ""),
    reason: String(reason || (hidden ? "إخفاء من قائمة العميل" : "إظهار في قائمة العميل")).slice(0, 300),
    prevHash: head.prevHash,
  });

  try {
    await store.commit(writes);
  } catch (error) {
    // ردّ الـcommit قد يضيع بعد نجاحه: نحلّ بالقراءة، لا بالتخمين.
    const after = await store.get(ORDER_HIDES_COLLECTION, accountPhone).catch(() => null);
    const nowHidden = Boolean(after?.data?.orderIds && Object.hasOwn(after.data.orderIds, id));
    if (nowHidden === hidden) return { hidden, replay: true, changed: false };
    throw error;
  }

  return { hidden, replay: false, changed: true, audit };
}

/** آخر صفّ تدقيق لإخفاء/إظهار هذا الطلب (للعرض في الإدارة). */
export function isHideAction(action) {
  return action === "hide" || action === "unhide";
}

export { parseOrderTime };

/**
 * الطلبات المخفية نفسها، للعرض في قسم «الطلبات المخفية» كي يستطيع العميل
 * إرجاعها. قراءة واحدة لكل طلب مخفي (بحدّ أقصى ١٠)، ولا تُقرأ إلا عند فتح
 * القسم — أي أن الصفحة العادية لا تدفع شيئًا مقابلها.
 * تُرجع حقول العرض وحدها، وبنفس قاعدة التعتيم: الطلب الأسبق من الحساب يبقى
 * بلا رقم وبلا حالة.
 */
export async function listHiddenOrders(
  { phone, accountCreatedAt, limit = 10, store = serverOrderStore } = {},
) {
  const accountPhone = normalizeAccountPhone(phone);
  if (!accountPhone) return [];
  const hiddenIds = await readHiddenOrderIds(accountPhone, { store });
  const ids = [...hiddenIds].slice(0, Math.max(1, Math.min(Number(limit) || 10, 25)));
  const accountMs = parseOrderTime(accountCreatedAt);
  const rows = [];
  for (const id of ids) {
    const order = await store.getData(ORDERS_COLLECTION, id).catch(() => null);
    if (!order) continue; // طلب محذوف أو معرّف قديم: لا نعرض صفًّا فارغًا
    const createdAtMs = parseOrderTime(order["Created at"]);
    const orderNumber = Number.isSafeInteger(Number(order["Order Number"])) ? Number(order["Order Number"]) : null;
    const masked = accountMs !== null && createdAtMs !== null && createdAtMs < accountMs;
    rows.push({
      id,
      orderNumber: masked ? null : orderNumber,
      createdAtMs,
      status: masked ? "" : String(order["Financial Status"] || ""),
      total: Number(order.Total || 0),
      currency: String(order.Currency || "EGP"),
      masked,
    });
  }
  return rows.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}
