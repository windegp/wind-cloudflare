// كتابات ويب هوك كاشير القديم بحساب السيرفر (بدل SDK المتصفح غير الموثّق)،
// حتى يمكن قفل الكتابة العامة على Orders وCustomers دون أن يتوقف تسجيل الدفع.
import { serverOrderStore } from "@/lib/serverOrderStore";
import { getCairoTimestamp } from "@/lib/analytics-helpers";

const MAX_ATTEMPTS = 4;

// قراءة ثم كتابة بشرط النسخة؛ عند تعارض تُعاد القراءة من جديد.
async function retryOnConflict(run) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (error?.code !== "ORDER_WRITE_CONFLICT" || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}

/**
 * يعلّم الطلب مدفوعًا مرة واحدة فقط. يرجّع true لمن طبّق الدفع، وfalse إن كان
 * الطلب مدفوعًا بالفعل، فلا يتكرر الإشعار ولا العدّادات مع ويب هوكين متزامنين.
 */
export async function claimLegacyPaidOrder(orderId, transactionId, { store = serverOrderStore } = {}) {
  return retryOnConflict(async () => {
    const order = await store.get("Orders", orderId);
    if (!order || order.data["Financial Status"] === "paid") return false;
    await store.commit([{
      collection: "Orders", id: orderId, version: order.version, merge: true,
      data: { "Financial Status": "paid", "Payment Method": "card", "Payment Reference": transactionId || "" },
    }]);
    return true;
  });
}

/** ملف العميل وعدّادات المتجر في commit واحد: الاثنان أو لا شيء. */
export async function applyLegacyPaidCustomer(orderData, { store = serverOrderStore } = {}) {
  const cleanPhone = orderData.Phone?.replace(/[^0-9]/g, "") || "";
  const customerId = orderData.Email ? orderData.Email.toLowerCase().trim() : cleanPhone;
  const total = Number(orderData.Total || 0);

  return retryOnConflict(async () => {
    const writes = [];
    let newCustomer = false;

    // معرّف لا يقبله مخزن السيرفر: نتخطى ملف العميل ولا نخسر العدّادات.
    if (/^[A-Za-z0-9_.@+-]{1,200}$/.test(customerId)) {
      const customer = await store.get("Customers", customerId);
      const orders = Number(customer?.data["Total Orders"] || 0);
      newCustomer = orders === 0;
      const paidFields = { Last_Order_Status: "Paid", last_active: getCairoTimestamp() };
      if (customer) {
        writes.push({
          collection: "Customers", id: customerId, version: customer.version, merge: true,
          data: {
            ...paidFields,
            "Total Orders": orders + 1,
            "Total Spent": Number(customer.data["Total Spent"] || 0) + total,
            hasAbandoned: false,
            segments: [orders >= 1 ? "VIP_Customer" : "Purchased_Once"],
          },
        });
      } else {
        const [firstName = "", ...rest] = String(orderData["Billing Name"] || "").split(" ");
        writes.push({
          collection: "Customers", id: customerId, create: true,
          data: {
            ...paidFields,
            "First Name": firstName,
            "Last Name": rest.join(" "),
            Email: orderData.Email || "",
            Phone: orderData.Phone || "",
            "Default Address Address1": orderData["Shipping Address1"] || "",
            "Default Address City": orderData["Shipping City"] || "",
            "Default Address Province": orderData["Shipping Province"] || "",
            "Total Orders": 1,
            "Total Spent": total,
            data_source: "WIND_Web",
            segments: ["Purchased_Once"],
          },
        });
      }
    } else if (customerId) {
      console.error(JSON.stringify({ event: "legacy_paid_customer_skipped", reason: "UNSUPPORTED_CUSTOMER_ID" }));
    }

    const settings = await store.get("settings", "siteSettings");
    if (settings) {
      const counters = settings.data.counters || {};
      writes.push({
        collection: "settings", id: "siteSettings", version: settings.version, merge: true,
        data: { counters: {
          ...counters,
          orders: Number(counters.orders || 0) + 1,
          sales: Number(counters.sales || 0) + total,
          customers: Number(counters.customers || 0) + (newCustomer ? 1 : 0),
        } },
      });
    }

    if (writes.length) await store.commit(writes);
  });
}
