// حذف مشترك نهائياً: يحدد المستندات المرتبطة بالاشتراك
// (Customers + Subscribers بالإيميل + SubscriberGamePhones بالتليفون)
// حتى يُعامل عند التسجيل من جديد كعميل جديد ويأخذ الخصم مرة أخرى.
export function subscriberDeleteTargets(customerId, customer, subscriber) {
  const emails = new Set();
  const phones = new Set();
  const addEmail = (v) => {
    const e = String(v || "").toLowerCase().trim();
    if (e.includes("@")) emails.add(e);
  };
  const addPhone = (v) => {
    const p = String(v || "").replace(/[^0-9]/g, "");
    if (p.length >= 10) phones.add(p);
  };
  addEmail(customer?.Email);
  addEmail(customer?.email);
  addEmail(customerId);
  addEmail(subscriber?.email);
  addPhone(customer?.Phone);
  addPhone(customer?.phone);
  addPhone(customerId);
  addPhone(subscriber?.phone);
  return { emails: [...emails], phones: [...phones] };
}

export function hasOrderHistory(customer) {
  return Number(customer?.["Total Orders"] || 0) > 0;
}

/**
 * سلة متروكة (مسودة) وليست طلباً حقيقياً. الشكل الحقيقي من الكود:
 * - مسودة الشيك آوت: `"Financial Status": "abandoned"` (src/app/checkout/page.js)،
 *   و`Name` بيبقى WIND-xxxx مش DRAFT-، فالفحص على الحالة هو الأساس.
 * - مستندات قديمة معرّفة DRAFT- (id أو Name).
 * "pending_payment" مش مسودة: طلب بطاقة اتحفظ على السيرفر وبينتظر الدفع،
 * فبيتحسب طلب حقيقي وبيوقف الحذف. وأي مستند بلا حالة معروفة بيتحسب حقيقي
 * كمان (نوقف الحذف بدل ما نمسح على العمى).
 */
export function isAbandonedCartOrder(order) {
  if (!order || typeof order !== "object") return false;
  const status = String(order["Financial Status"] || "").trim().toLowerCase();
  if (status === "abandoned") return true;
  const id = String(order.id || "");
  // مسودة تحولت لطلب: نسخة من الطلب الحقيقي، والطلب نفسه (لو موجود) هو الذي يمنع الحذف.
  if (status === "converted" && id.startsWith("WIND-A-")) return true;
  const name = String(order.Name || "");
  return id.startsWith("DRAFT-") || name.startsWith("DRAFT-");
}

/** الطلبات الحقيقية فقط: كل اللي مش سلة متروكة. */
export function realOrders(orders = []) {
  return (Array.isArray(orders) ? orders : []).filter((order) => !isAbandonedCartOrder(order));
}

/** سلات متروكة للعميل (اللي بتتمسح معاه زي الأول، ومش بتوقف حذفه). */
export function abandonedCartOrders(orders = []) {
  return (Array.isArray(orders) ? orders : []).filter((order) => isAbandonedCartOrder(order));
}

/**
 * عميل عنده طلبات حقيقية؟ عدّاد الطلبات على مستنده، أو أي طلب مش سلة متروكة.
 * عميل عنده سلة متروكة بس → ماعندوش طلبات، فيقدر يتشال.
 */
export function customerHasOrders(customer, orders = []) {
  if (hasOrderHistory(customer)) return true;
  return realOrders(orders).length > 0;
}

/**
 * يقسم العملاء المحددين للحذف العام إلى قابلين للحذف ومتخطّين.
 * entries: [{ id, customer, orders, ordersUnavailable, ordersTruncated }]
 * - عنده أي طلب حقيقي → skipped/reason "has_orders"
 * - تعذّرت قراءة طلباته → skipped/reason "orders_unknown" (ما نمسحش على العمى)
 * - قراءة طلباته وصلت لسقف الصفحة (hasMore) → skipped/reason "orders_unknown":
 *   فيه صفوف ماتشوفناش، وممكن يكون فيهم طلب حقيقي، فمانقررش من الناقص.
 * - سلة متروكة بس (أو مافيش طلبات) → يتشال زي ما هو.
 */
export function splitDeletableCustomers(entries = []) {
  const deletable = [];
  const skipped = [];
  for (const entry of entries) {
    const id = entry?.id;
    if (!id) continue;
    if (entry.ordersUnavailable || entry.ordersTruncated) {
      skipped.push({ id, reason: "orders_unknown" });
    } else if (customerHasOrders(entry.customer, entry.orders)) {
      skipped.push({ id, reason: "has_orders" });
    } else {
      deletable.push(id);
    }
  }
  return { deletable, skipped };
}
