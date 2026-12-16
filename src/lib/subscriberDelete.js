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
