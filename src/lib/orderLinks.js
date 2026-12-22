// ============================================
// 🔗 ربط الطلبات بالحساب — المرحلة ٢
// ============================================
//
// مستند واحد لكل طلب: `WindOrderLinks/{orderId}`. معرّف المستند هو معرّف
// الطلب نفسه، وهذا وحده يجعل العملية idempotent: إعادة المحاولة تصطدم بشرط
// `create` أو تجد المستند فتُعيد النتيجة نفسها.
//
// القاعدتان اللتان لا تُخترقان هنا:
//
// ١) الرابط وصفّ الأثر يُكتبان في **commit واحد**. `linkOrder` و`unlinkOrder`
//    يبنيان قائمة كتابات من عنصرين ثم ينادي `store.commit` مرة واحدة. فشل
//    أحدهما يفشل الاثنين، فلا توجد لحظة يكون فيها رابط بلا صف تدقيق.
// ٢) لا حذف ولا تعديل للسجل. `appendLinkAudit` تنتج `create: true` فقط،
//    وفكّ الربط كتابة حالة (`state: "unlinked"`) لا حذف.
//
// الحدّ الزمني (قرار إسلام «ب»): الربط التلقائي لا يمسّ طلبًا أُنشئ قبل
// تاريخ إنشاء الحساب. الرقم يثبت السيطرة عليه الآن لا ملكية تاريخ سابق،
// والأقدم يُطالَب برقم الطلب (أو يربطه موظف بسبب مكتوب).

import { serverOrderStore } from "@/lib/serverOrderStore";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { parseOrderTime } from "@/lib/accountOrders";
import {
  LINK_AUDIT_COLLECTION,
  ORDER_LINKS_COLLECTION,
  LINK_METHODS,
  LINK_ACTOR_TYPES,
  appendLinkAudit,
} from "@/lib/linkAudit";

export { LINK_AUDIT_COLLECTION, ORDER_LINKS_COLLECTION };

const ORDERS_COLLECTION = "Orders";
const CHECKOUT_ATTEMPTS = "WindCheckoutAttempts";
const ORDER_ID_PATTERN = /^WIND-[A-Za-z0-9-]{8,100}$/;
// الطرق التلقائية: لا تُستخدم إلا داخل نافذة «بعد إنشاء الحساب».
// الطرق الصريحة تُثبت حيازة الطلب نفسه (رقم الطلب، أو قرار موظف بسبب).
const AUTOMATIC_METHODS = new Set(["checkout_session", "login_claim"]);

export class OrderLinkError extends Error {
  constructor(code, status, message) {
    super(message || code);
    this.code = code;
    this.status = status || 400;
  }
}

const fail = (code, status, message) => {
  throw new OrderLinkError(code, status, message);
};

function requireOrderId(orderId) {
  const value = String(orderId ?? "").trim();
  if (!ORDER_ID_PATTERN.test(value)) fail("INVALID_ORDER_ID", 400, "رقم الطلب غير صالح.");
  return value;
}

function isoNow(now) {
  const date = typeof now === "function" ? now() : now || new Date();
  const parsed = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(parsed.getTime())) fail("INVALID_TIMESTAMP", 400);
  return parsed.toISOString();
}

/** تاريخ إنشاء الطلب: من الإسقاط `Orders` أولًا، ثم محاولة الشيك أوت. */
export async function readOrderCreatedAt(orderId, { store = serverOrderStore } = {}) {
  const order = await store.getData(ORDERS_COLLECTION, orderId).catch(() => null);
  const fromOrder = parseOrderTime(order?.["Created at"]);
  if (fromOrder !== null) return { ms: fromOrder, iso: new Date(fromOrder).toISOString(), order };
  const attempt = await store.getData(CHECKOUT_ATTEMPTS, orderId).catch(() => null);
  const fromAttempt = parseOrderTime(attempt?.createdAt);
  if (fromAttempt !== null) return { ms: fromAttempt, iso: new Date(fromAttempt).toISOString(), order };
  return { ms: null, iso: "", order };
}

/** صفوف السجل لطلب واحد، مرتبة، مع موضع الكتابة التالي. */
export async function readAuditHead(orderId, { store = serverOrderStore } = {}) {
  const rows = await store
    .query(LINK_AUDIT_COLLECTION, {
      filters: [{ field: "orderId", op: "EQUAL", value: orderId }],
      limit: 200,
    })
    .catch(() => []);
  const ordered = [...rows].sort((a, b) => Number(a.data?.seq || 0) - Number(b.data?.seq || 0));
  const last = ordered[ordered.length - 1];
  return {
    rows: ordered,
    seq: Number(last?.data?.seq || 0) + 1,
    prevHash: String(last?.data?.hash || ""),
  };
}

// يُقرأ مع `version` (updateTime) لأن فكّ الربط وإعادة الربط يحتاجان شرطًا
// مسبقًا على المستند: بلا precondition يرفض `encodeCommitWrites` الكتابة،
// وبه لا نطمس تغييرًا حدث بين القراءة والكتابة.
export async function readLink(orderId, { store = serverOrderStore } = {}) {
  const record = await store.get(ORDER_LINKS_COLLECTION, requireOrderId(orderId)).catch((error) => {
    if (error?.code === "INVALID_ORDER_DOCUMENT_ID") return null;
    throw error;
  });
  return record ? { ...record.data, version: record.version } : null;
}

/**
 * يربط طلبًا بحساب: كتابة الرابط + صف التدقيق في commit واحد.
 * يُعيد { linked, replay, link, audit } — أو يرمي OrderLinkError.
 */
export async function linkOrder(input = {}, { store = serverOrderStore, now = () => new Date() } = {}) {
  const orderId = requireOrderId(input.orderId);
  const accountPhone = normalizeAccountPhone(input.accountPhone);
  const method = String(input.method || "");
  const actorType = String(input.actorType || "system");
  const actorId = String(input.actorId || "").trim().slice(0, 120);
  const reason = String(input.reason || "").trim().slice(0, 300);

  if (!accountPhone) fail("INVALID_ACCOUNT_PHONE", 400, "رقم الحساب غير صالح.");
  if (!LINK_METHODS.includes(method)) fail("INVALID_LINK_METHOD", 400);
  if (!LINK_ACTOR_TYPES.includes(actorType)) fail("INVALID_ACTOR_TYPE", 400);
  if (actorType === "admin" && !actorId) fail("ACTOR_ID_REQUIRED", 400, "حركة الموظف تحتاج معرّفًا.");

  const existing = await readLink(orderId, { store });
  if (existing && existing.state === "linked") {
    if (existing.accountPhone === accountPhone) {
      return { linked: true, replay: true, link: existing, audit: null };
    }
    fail("ORDER_ALREADY_LINKED", 409, "الطلب مرتبط بحساب آخر. افكّ الربط أولًا.");
  }

  const { ms: orderMs, iso: orderIso, order } = await readOrderCreatedAt(orderId, { store });
  if (!order) fail("ORDER_NOT_FOUND", 404, "لا يوجد طلب بهذا الرقم.");
  const orderPhone = normalizeAccountPhone(order?.Phone);
  if (orderPhone && orderPhone !== accountPhone) {
    // حماية من ربط الطلب بالعميل الخطأ: هاتف الطلب نفسه يجب أن يطابق الحساب.
    fail("ORDER_PHONE_MISMATCH", 409, "هاتف الطلب لا يطابق هاتف هذا الحساب.");
  }

  // قرار «ب»: التلقائي لا يتجاوز تاريخ إنشاء الحساب.
  if (AUTOMATIC_METHODS.has(method)) {
    const customer = await store.getData("Customers", accountPhone).catch(() => null);
    const accountMs = parseOrderTime(customer?.accountCreatedAt);
    if (accountMs === null) {
      fail("ACCOUNT_CREATED_AT_MISSING", 409, "لا تاريخ إنشاء لهذا الحساب، فالربط التلقائي غير مسموح.");
    }
    if (orderMs !== null && orderMs < accountMs) {
      fail("ORDER_BEFORE_ACCOUNT", 409, "هذا الطلب أقدم من حسابك. أدخل رقم الطلب لتأكيده.");
    }
  }

  const at = isoNow(now);
  const head = await readAuditHead(orderId, { store });
  const previousAccountPhone = existing && existing.state === "unlinked"
    ? String(existing.accountPhone || "")
    : "";
  const action = existing && existing.state === "unlinked" ? "relink" : "link";

  const writes = [
    existing && existing.state === "unlinked"
      ? {
        collection: ORDER_LINKS_COLLECTION,
        id: orderId,
        version: existing.version,
        data: {
          schemaVersion: 1,
          orderId,
          accountPhone,
          customerId: String(input.customerId || "").trim().slice(0, 120),
          orderNumber: Number.isSafeInteger(Number(order?.["Order Number"])) ? Number(order["Order Number"]) : null,
          orderCreatedAt: orderIso,
          state: "linked",
          method,
          linkedAt: at,
          updatedAt: at,
        },
      }
      : {
        collection: ORDER_LINKS_COLLECTION,
        id: orderId,
        create: true,
        data: {
          schemaVersion: 1,
          orderId,
          accountPhone,
          customerId: String(input.customerId || "").trim().slice(0, 120),
          orderNumber: Number.isSafeInteger(Number(order?.["Order Number"])) ? Number(order["Order Number"]) : null,
          orderCreatedAt: orderIso,
          state: "linked",
          method,
          linkedAt: at,
          updatedAt: at,
        },
      },
  ];

  const audit = await appendLinkAudit(writes, {
    orderId,
    seq: head.seq,
    action,
    method,
    actorType,
    actorId,
    accountPhone,
    previousAccountPhone,
    customerId: String(input.customerId || "").trim().slice(0, 120),
    at,
    orderCreatedAt: orderIso,
    reason,
    prevHash: head.prevHash,
  });

  try {
    await store.commit(writes);
  } catch (error) {
    // قد يضيع ردّ الـcommit بعد نجاحه. نحلّ بالمفتاح دائمًا، لا بالتخمين.
    const recovered = await readLink(orderId, { store }).catch(() => null);
    if (recovered && recovered.state === "linked" && recovered.accountPhone === accountPhone) {
      return { linked: true, replay: true, link: recovered, audit };
    }
    throw error;
  }

  return {
    linked: true,
    replay: false,
    link: { ...writes[0].data, version: null },
    audit,
  };
}

/**
 * فكّ الربط: كتابة حالة (`state: "unlinked"`) + صف تدقيق، في commit واحد.
 * لا حذف: أثر الرابط الأصلي يبقى، والمفتاح يبقى محجوزًا.
 */
export async function unlinkOrder(input = {}, { store = serverOrderStore, now = () => new Date() } = {}) {
  const orderId = requireOrderId(input.orderId);
  const actorType = String(input.actorType || "admin");
  const actorId = String(input.actorId || "").trim().slice(0, 120);
  const reason = String(input.reason || "").trim().slice(0, 300);
  if (!LINK_ACTOR_TYPES.includes(actorType)) fail("INVALID_ACTOR_TYPE", 400);
  if (actorType === "admin" && !actorId) fail("ACTOR_ID_REQUIRED", 400, "حركة الموظف تحتاج معرّفًا.");
  if (!reason) fail("UNLINK_REASON_REQUIRED", 400, "سبب فكّ الربط مطلوب.");

  const existing = await readLink(orderId, { store });
  if (!existing) fail("ORDER_NOT_LINKED", 404, "هذا الطلب غير مرتبط بحساب.");
  if (existing.state === "unlinked") {
    return { linked: false, replay: true, link: existing, audit: null };
  }

  const at = isoNow(now);
  const head = await readAuditHead(orderId, { store });
  const writes = [{
    collection: ORDER_LINKS_COLLECTION,
    id: orderId,
    version: existing.version,
    data: { state: "unlinked", updatedAt: at },
  }];

  const audit = await appendLinkAudit(writes, {
    orderId,
    seq: head.seq,
    action: "unlink",
    method: LINK_METHODS.includes(input.method) ? input.method : "admin_manual",
    actorType,
    actorId,
    accountPhone: "",
    previousAccountPhone: String(existing.accountPhone || ""),
    customerId: String(existing.customerId || ""),
    at,
    orderCreatedAt: String(existing.orderCreatedAt || ""),
    reason,
    prevHash: head.prevHash,
  });

  try {
    await store.commit(writes);
  } catch (error) {
    const recovered = await readLink(orderId, { store }).catch(() => null);
    if (recovered && recovered.state === "unlinked") {
      return { linked: false, replay: true, link: recovered, audit };
    }
    throw error;
  }

  return { linked: false, replay: false, link: { ...existing, ...writes[0].data }, audit };
}

/**
 * كتابات رابط طلب **جديد** — تُضاف إلى نفس الـcommit الذي ينشئ الطلب.
 * لا تقرأ ولا تكتب بنفسها: تُرجع الكتابات ليضمّها المُنادي إلى قائمته، فيبقى
 * إنشاء الطلب ورابطه وأثر الربط في كتابة واحدة ذرّية (التصميم ٤.١).
 *
 * الصف الأول للطلب دائمًا (`seq: 1`, `prevHash: ""`)، لأن الطلب جديد ولم
 * يكن له سجل قبل هذه اللحظة. أي رابط سابق بنفس المعرّف يفشل بشرط `create`.
 */
export async function buildNewOrderLinkWrites(input = {}) {
  const orderId = requireOrderId(input.orderId);
  const accountPhone = normalizeAccountPhone(input.accountPhone);
  if (!accountPhone) fail("INVALID_ACCOUNT_PHONE", 400, "رقم الحساب غير صالح.");
  const at = isoNow(input.now || (() => new Date()));
  const orderCreatedAt = String(input.orderCreatedAt || at);
  const customerId = String(input.customerId || accountPhone).trim().slice(0, 120);
  const orderNumber = Number.isSafeInteger(Number(input.orderNumber)) ? Number(input.orderNumber) : null;

  const writes = [{
    collection: ORDER_LINKS_COLLECTION,
    id: orderId,
    create: true,
    data: {
      schemaVersion: 1, orderId, accountPhone, customerId, orderNumber, orderCreatedAt,
      state: "linked", method: "checkout_session", linkedAt: at, updatedAt: at,
    },
  }];
  const audit = await appendLinkAudit(writes, {
    orderId, seq: 1, action: "link", method: "checkout_session", actorType: "customer",
    actorId: "", accountPhone, customerId, at, orderCreatedAt, reason: "", prevHash: "",
  });
  return { writes, audit };
}
