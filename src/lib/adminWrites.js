// ============================================
// ✍️ ADMIN WRITES — منطق الكتابة الإدارية على السيرفر
// ============================================
//
// كل كتابة كانت لوحة الأدمن تعملها من المتصفح على Orders/Customers صارت
// هنا: نفس الحقول، نفس تحديث العدّادات، ونفس دلالات الحذف. المنطقية لا
// تعرف Firestore مباشرة — تستقبل `store` (انظر adminWriteStore) فيسهل
// اختبارها بمخزن وهمي.
//
// ما تغيّر مقارنة بالمتصفح: التوقيت يُحسب على السيرفر (نفس صيغة القاهرة)،
// وقيم الحالة تُتحقق من قوائم مسموحة، وحذف الطلبات والعدّادات في commit واحد.

import {
  FULFILLMENT_OPTIONS,
  PAYMENT_OPTIONS,
  canEditPayment,
  paymentPatchForFulfillment,
} from "@/lib/fulfillmentStatus";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { checkoutFingerprint } from "@/lib/durableCheckout";
import { CUSTOMER_EFFECTS } from "@/lib/checkoutCustomerEffects";
import { abandonedCartOrders, splitDeletableCustomers } from "@/lib/subscriberDelete";

export class AdminWriteError extends Error {
  constructor(code, status = 400, details = null) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// سجل تدقيق تغييرات الحالة: مجموعة خاصة لا تظهر في القواعد، فتقع تحت
// المنع الافتراضي `match /{document=**} { allow read, write: if false; }`
// (آخر firestore.rules) — أي أن أي عميل متصفح، بما فيهم المالك، لا يقرأها
// ولا يكتبها. الكتابة هنا بحساب الخدمة فقط، والقراءة للوحة لاحقًا عبر مسار
// سيرفر محمي. سبب اختيارها: لا تحتاج تعديل قواعد، ومحتواها (من غيّر ماذا
// ومتى) لا يجوز أن يكون قابلًا للتعديل من المتصفح.
export const AUDIT_COLLECTION = "WindAdminAudit";

const AUDITED_ACTIONS = new Set(["fulfillment", "payment"]);

const ORDER_ACTIONS = new Set([
  "fulfillment",
  "payment",
  "whatsapp_recovery",
  "whatsapp_confirmation",
]);

// معرّفات طلبات Shopify تبدأ بـ "#" (مثل "#12345")، فالسطر يسمح بها.
const DOC_ID = /^#?[A-Za-z0-9_.@+-]{1,200}$/;

function requireId(value, code) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!DOC_ID.test(id)) throw new AdminWriteError(code, 400);
  return id;
}

function requireIdList(value, max) {
  if (!Array.isArray(value) || !value.length) throw new AdminWriteError("ids_required", 400);
  if (value.length > max) throw new AdminWriteError("too_many_ids", 400);
  return value.map((id) => requireId(id, "invalid_id"));
}

// ── تعديل طلب واحد ────────────────────────────────────────────────
// actions: fulfillment | payment | whatsapp_recovery | whatsapp_confirmation
// يرجع { patch } — نفس الحقول التي كانت الصفحة تكتبها وتطبّقها محليًا.
export async function applyOrderAction({
  store,
  orderId,
  action,
  value,
  actor = null,
  now = Date.now(),
  auditId = null,
}) {
  const id = requireId(orderId, "invalid_order_id");
  if (!ORDER_ACTIONS.has(action)) throw new AdminWriteError("unknown_action", 400);

  const order = await store.get("Orders", id);
  if (!order) throw new AdminWriteError("order_not_found", 404);
  const data = order.data || {};

  let patch;
  let field = null;
  if (action === "fulfillment") {
    if (!FULFILLMENT_OPTIONS.some((o) => o.value === value)) {
      throw new AdminWriteError("invalid_fulfillment_status", 400);
    }
    patch = {
      "Fulfillment Status": value,
      ...paymentPatchForFulfillment(data, value),
      fulfillmentUpdatedAtMs: now,
      "Status Updated At": getCairoTimestamp(),
    };
  } else if (action === "payment") {
    if (!PAYMENT_OPTIONS.some((o) => o.value === value)) {
      throw new AdminWriteError("invalid_payment_status", 400);
    }
    // الكارت يتغيّر من ويب هوك كاشير فقط — نفس شرط canEditPayment في الصفحة.
    if (!canEditPayment(data)) throw new AdminWriteError("payment_not_editable", 409);
    patch = { "Financial Status": value, "Status Updated At": getCairoTimestamp() };
  } else if (action === "whatsapp_recovery") {
    patch = { "WhatsApp Recovery Sent At": getCairoTimestamp() };
  } else {
    patch = { "WhatsApp Confirmation Sent At": getCairoTimestamp() };
  }

  if (action === "fulfillment") field = "Fulfillment Status";
  else if (action === "payment") field = "Financial Status";

  const writes = [{ collection: "Orders", id, data: patch, merge: true }];

  // سجل التدقيق في نفس الـ commit: إما أن يُكتب التغيير وسجله معًا أو لا شيء.
  let audit = null;
  if (AUDITED_ACTIONS.has(action) && actor?.uid) {
    audit = {
      action,
      orderId: id,
      field,
      from: data[field] ?? null,
      to: patch[field] ?? null,
      adminUid: actor.uid,
      adminRole: actor.role || null,
      at: getCairoTimestamp(),
      atMs: now,
    };
    writes.push({
      collection: AUDIT_COLLECTION,
      id: auditId || `${now}-${Math.random().toString(36).slice(2, 10)}`,
      data: audit,
      merge: false,
    });
  }

  await store.commit(writes);
  return { patch, audit };
}

// ── حذف طلبات + العدّادات في عملية واحدة ───────────────────────────
// نفس دلالة الصفحة: الطلب غير المدفوع/غير المسلَّم لا يُخصم من العدّادات
// إن كانت حالته "abandoned"؛ ما عدا ذلك يُخصم عدده وإجماليه.
export async function bulkDeleteOrders({ store, ids }) {
  const list = requireIdList(ids, 50);

  const existing = [];
  let counterOrders = 0;
  let counterSales = 0;
  const perCustomer = new Map(); // ما يُخصم من ملف كل عميل
  for (const id of list) {
    const order = await store.get("Orders", id);
    if (!order) continue;
    existing.push(id);
    const data = order.data || {};
    const total = Number(data.Total || 0) || 0;
    // طلب المسار المؤجّل له سجل صريح يثبت أنه دخل العدّادات.
    const durable = id.startsWith("WIND-D-");
    const counted = durable
      ? Boolean(await store.get(CUSTOMER_EFFECTS, await checkoutFingerprint({ orderId: id, effect: "customer_counters_v1" })))
      : !["abandoned", "converted"].includes(data["Financial Status"]);
    if (!counted) continue;
    counterOrders += 1;
    counterSales += total;
    const email = String(data.Email || "").toLowerCase().trim();
    // الطلبات القديمة بلا سجل: لا نخمّن ما أضافته لملف العميل — بس بنسجّل
    // صاحبها عشان نتحقق بعده هل فضله أي طلب أصلًا (شوف تحت).
    if (DOC_ID.test(email)) {
      const sum = perCustomer.get(email) || { orders: 0, spent: 0, counted: 0 };
      perCustomer.set(email, {
        orders: sum.orders + 1, spent: sum.spent + total,
        counted: sum.counted + (durable ? 1 : 0),
      });
    }
  }

  if (!existing.length) return { deleted: 0, counters: { orders: 0, sales: 0 } };

  const writes = existing.map((id) => ({ collection: "Orders", id, delete: true }));
  for (const [customerId, sum] of perCustomer) {
    const customer = await store.get("Customers", customerId);
    if (!customer) continue;
    // قراءة واحدة محدودة لكل عميل متأثر: هل فضله أي طلب مسجّل على بريده؟
    // لو مفيش، عدّاداته بتتظبط على صفر بدل ما تفضل محسوبة كعميل عائد —
    // وده اللي كان بيخلي عميل «اتمسح طلباته» ما ياخدش كود أول طلب.
    // الاستعلام بـlimit 1، فالتكلفة قراءة واحدة لكل عميل في الدفعة (بحد أقصى 50).
    // القراءة بتحصل قبل الـcommit، فالطلبات المحذوفة لسه موجودة: بنقرا
    // بحد أقصى (عدد المحذوف + 1) ونستبعد اللي بنحذفه، فالتكلفة محدودة
    // بالدفعة (بحد أقصى 51 مستندًا) وما بتبقاش مسحًا لكل العملاء.
    let remaining = null;
    try {
      remaining = await store.query("Orders", {
        filters: [{ field: "Email", op: "EQUAL", value: customerId }], limit: list.length + 1,
      });
    } catch { remaining = null; }
    const deleting = new Set(list);
    const hasRemaining = Array.isArray(remaining) && remaining.some((row) => !deleting.has(row?.id));
    const data = hasRemaining
      ? {
          "Total Orders": Math.max(0, Number(customer.data?.["Total Orders"] || 0) - sum.orders),
          "Total Spent": Math.max(0, Number(customer.data?.["Total Spent"] || 0) - sum.spent),
        }
      : { "Total Orders": 0, "Total Spent": 0 };
    // مفيش طلبات باقية ⇒ صفر بغض النظر عن نوع الطلبات المحذوفة.
    // فيه طلبات باقية والطلبات المحذوفة قديمة (بلا سجل عدّاد) ⇒ ما نخمّنش،
    // فما بنكتبش حاجة على عدّاداتها.
    if (hasRemaining && sum.counted === 0) continue;
    writes.push({ collection: "Customers", id: customerId, merge: true, data });
  }
  if (counterOrders > 0) {
    writes.push({
      collection: "settings",
      id: "siteSettings",
      transform: [
        { fieldPath: "counters.orders", increment: -counterOrders },
        { fieldPath: "counters.sales", increment: -counterSales },
      ],
    });
  }

  await store.commit(writes);
  return { deleted: existing.length, counters: { orders: counterOrders, sales: counterSales } };
}

// ── تصحيح بيانات العملاء القديمة (fixOldData) ──────────────────────
// نفس شرط الصفحة: أي عميل بلا last_active أو data_source مختلف يُصحَّح.
export async function backfillCustomers({ store, maxWrites = 400 }) {
  const { documents } = await store.listAll("Customers");
  const patches = [];
  for (const row of documents) {
    const data = row.data || {};
    if (!data.last_active || data.data_source !== "WIND_Web") {
      patches.push({
        collection: "Customers",
        id: row.id,
        data: {
          last_active: "2024-01-01 00:00:00",
          data_source: data.data_source || "Shopify_Import",
        },
        merge: true,
      });
    }
  }

  for (let i = 0; i < patches.length; i += maxWrites) {
    await store.commit(patches.slice(i, i + maxWrites));
  }
  return { updated: patches.length };
}

// ── حذف عملاء (ومسوداتهم فقط) ──────────────────────────────────────
// نفس قاعدة الصفحة: عميل عنده طلب حقيقي لا يُحذف، والعميل الذي تعذّر
// جلب طلباته يُتخطى (orders_unknown) بدل الحذف على العمى.
export async function deleteCustomers({ store, ids, orderPageLimit = 200 }) {
  const list = requireIdList(ids, 50);

  const entries = [];
  for (const id of list) {
    const customer = await store.get("Customers", id);
    if (!customer) continue;
    const data = customer.data || {};
    const email = String(data.Email || data.email || "").toLowerCase().trim();
    const phone = String(data.Phone || data.phone || "").replace(/[^0-9]/g, "");

    const orders = [];
    let ordersUnavailable = false;
    let ordersTruncated = false;
    const collect = async (field, value) => {
      if (!value) return;
      try {
        const rows = await store.query("Orders", {
          filters: [{ field, op: "EQUAL", value }],
          limit: orderPageLimit,
        });
        for (const row of rows || []) orders.push({ id: row.id, ...(row.data || {}) });
        if ((rows || []).length >= orderPageLimit) ordersTruncated = true;
      } catch {
        ordersUnavailable = true;
      }
    };
    await collect("Email", email);
    await collect("Phone", phone);

    entries.push({ id, customer: data, orders, ordersUnavailable, ordersTruncated });
  }

  const { deletable, skipped } = splitDeletableCustomers(entries);

  const writes = [];
  for (const entry of entries) {
    if (!deletable.includes(entry.id)) continue;
    const data = entry.customer || {};
    const email = String(data.Email || data.email || "").toLowerCase().trim();
    const phone = String(data.Phone || data.phone || "").replace(/[^0-9]/g, "");
    if (email) writes.push({ collection: "Orders", id: `DRAFT-${email}`, delete: true });
    if (phone) writes.push({ collection: "Orders", id: `DRAFT-${phone}`, delete: true });
    for (const draft of abandonedCartOrders(entry.orders)) {
      if (draft?.id) writes.push({ collection: "Orders", id: draft.id, delete: true });
    }
    writes.push({ collection: "Customers", id: entry.id, delete: true });
  }

  for (let i = 0; i < writes.length; i += 400) {
    await store.commit(writes.slice(i, i + 400));
  }

  return { deleted: deletable.length, skipped, deletedIds: deletable };
}
