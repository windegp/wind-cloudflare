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
 * عميل عنده طلبات مسجّلة؟ إما عدّاد الطلبات على مستند العميل، أو أي طلب
 * فعلي في كولكشن Orders. الحذف العام بيستخدمها عشان ما يمسحش تاريخ طلبات.
 */
export function customerHasOrders(customer, orders = []) {
  if (hasOrderHistory(customer)) return true;
  return Array.isArray(orders) && orders.length > 0;
}

/**
 * يقسم العملاء المحددين للحذف العام إلى قابلين للحذف ومتخطّين.
 * entries: [{ id, customer, orders, ordersUnavailable }]
 * - عنده أي طلب → skipped/reason "has_orders"
 * - تعذّرت قراءة طلباته → skipped/reason "orders_unknown" (ما نمسحش على العمى)
 * اللي ماعندوش طلبات يفضل يتشال زي ما هو.
 */
export function splitDeletableCustomers(entries = []) {
  const deletable = [];
  const skipped = [];
  for (const entry of entries) {
    const id = entry?.id;
    if (!id) continue;
    if (entry.ordersUnavailable) {
      skipped.push({ id, reason: "orders_unknown" });
    } else if (customerHasOrders(entry.customer, entry.orders)) {
      skipped.push({ id, reason: "has_orders" });
    } else {
      deletable.push(id);
    }
  }
  return { deletable, skipped };
}
