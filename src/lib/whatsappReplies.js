// ============================================
// 💬 WhatsApp replies — pure helpers for the admin page
// ============================================
//
// Builds the "conversations" the redesigned /admin/whatsapp page shows
// from three raw sources: customer replies (`whatsappReplies`), delivery
// statuses (`whatsappStatuses`) and recent orders (`Orders`). No I/O
// here — the route owns the Firestore reads, so everything below is
// unit-testable in isolation.
//
// A conversation is one order-confirmation exchange with one customer:
//   - kind "reply": the customer answered (a whatsappReplies doc exists).
//   - kind "waiting": a confirmation was sent via the Cloud API and no
//     reply arrived yet (a whatsappStatuses doc with no matching reply).
// Manual WhatsApp-app sends leave no record anywhere, so they never
// produce a card — see docs/whatsapp-webhook.md.
//
// The customer name and the order come from the Orders collection,
// matched by phone (the most recent order for that phone). The sender
// does not record wamid → order, so the matched order is best-effort:
// if a customer has several orders, the shown one may differ from the
// one the confirmation was about.

import { orderDisplayLabel } from "./orderDisplayNumber";

// هاتف الاختبار الافتراضي من نظام أوامر التجربة (PR #122): رسائل
// التجربة تُرسل إلى هذا الرقم، فالرد الوارد منه — أو من طلب موسوم
// isTest — يُعدّ رسالة تجريبية.
export const DEFAULT_TEST_PHONE = "01055351494";

export const CONVERSATION_LIMIT = 50;

// تنظيف رقم هاتف للمطابقة: أرقام فقط، وتحويل 20xxxxxxxxxx إلى
// 01xxxxxxxxx (نفس قاعدة normalizeEgyptPhone في bostaSend — نسخة
// محلية صغيرة هنا لتجنب استيراد عبر النطاقات).
export function normalizePhoneForMatch(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("20")) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

// "Created at" في الطلبات بصيغتين مختلطتين: ISO، ونص القاهرة
// "YYYY-MM-DD HH:MM:SS +0200". يرجع الميلي ثانية أو null.
export function parseOrderCreatedMs(value) {
  if (!value) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const s = String(value).trim();
  const iso = Date.parse(s);
  if (Number.isFinite(iso)) return iso;
  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*([+-])(\d{2})(\d{2})$/,
  );
  if (!m) return null;
  const [, y, mo, d, h, mi, sec, sign, oh, om] = m;
  const offsetMs =
    (Number(oh) * 60 + Number(om)) * 60 * 1000 * (sign === "-" ? -1 : 1);
  return (
    Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(sec),
    ) - offsetMs
  );
}

// ---- تنسيق التواريخ بتوقيت القاهرة صراحة ----
//
// الصفحة القديمة كانت تستخدم toLocaleString("ar-EG") دون timeZone،
// فتعرض التاريخ بتوقيت جهاز المتصفح — وهذا سبب ظهور التواريخ متقدمة
// يومًا. كل التنسيقات هنا تثبّت Africa/Cairo.

function cairoParts(value) {
  if (!value) return null;
  let d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    // صيغة نص القاهرة "YYYY-MM-DD HH:MM:SS +0200" لا يفهمها كل
    // متصفح (سفاري مثلاً) — جرّب المحلل المتسامح قبل الاستسلام.
    const ms = parseOrderCreatedMs(value);
    if (ms == null) return null;
    d = new Date(ms);
  }
  return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
    timeZone: "Africa/Cairo",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d);
}

// "9 ديسمبر 2026"
export function formatCairoDate(value) {
  const parts = cairoParts(value);
  if (!parts) return "—";
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${get("day")} ${get("month")} ${get("year")}`;
}

// "01:13 مساءً" — فترة اليوم بصيغتها الكاملة بدل "م"/"ص" المختصرة.
export function formatCairoTime(value) {
  const parts = cairoParts(value);
  if (!parts) return "—";
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  const period = get("dayPeriod") === "ص" ? "صباحًا" : "مساءً";
  return `${get("hour")}:${get("minute")} ${period}`;
}

// "9 ديسمبر 2026 · 01:13 مساءً"
export function formatCairoDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${formatCairoDate(value)} · ${formatCairoTime(value)}`;
}

// ---- البحث ----

// توحيد نص البحث: أرقام عربية مشرقية ← غربية، وحذف المسافات
// والشرطات و"#"، وأحرف صغيرة.
export function normalizeSearchText(value) {
  return String(value || "")
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s#\-+]/g, "")
    .toLowerCase();
}

// هل تطابق المحادثة نص البحث (بعد توحيده)؟ يطابق رقم الهاتف أو رقم
// الطلب أو اسم العميل.
export function conversationMatchesSearch(conversation, rawQuery) {
  const query = normalizeSearchText(rawQuery);
  if (!query) return true;
  const phone = normalizePhoneForMatch(conversation.from || "");
  // الرقم قد يُكتب بصيغة 20… أو 01… — وحّد صيغة البحث كما وحّدت صيغة الهاتف.
  const queryPhone = normalizePhoneForMatch(query);
  if (queryPhone && phone.includes(queryPhone)) return true;
  const orderNumber = String(conversation.order?.number ?? "").replace(
    /\D/g,
    "",
  );
  if (orderNumber && orderNumber.includes(query)) return true;
  const label = normalizeSearchText(conversation.order?.label || "");
  if (label && label.includes(query)) return true;
  const name = normalizeSearchText(conversation.customerName || "");
  if (name && name.includes(query)) return true;
  return false;
}

// ---- التسميات ----

export const INTENT_LABEL = {
  confirm: "تم التأكيد",
  cancel: "تم الإلغاء",
  reschedule: "تغيير الموعد",
};

export const DELIVERY_STATUS_LABEL = {
  sent: "تم الإرسال",
  delivered: "تم التسليم",
  read: "تمت القراءة",
};

export function paymentMethodLabel(method) {
  const methods = {
    card: "بطاقة ائتمان",
    cod: "الدفع عند الاستلام",
    instapay: "إنستا باي",
  };
  return methods[String(method || "").toLowerCase()] || method || "غير مسجل";
}

// حالة المحادثة المعروضة على البطاقة.
export function conversationStatus(conversation) {
  if (conversation.kind === "waiting") {
    return { key: "waiting", label: "في انتظار الرد" };
  }
  if (conversation.intent && INTENT_LABEL[conversation.intent]) {
    return { key: conversation.intent, label: INTENT_LABEL[conversation.intent] };
  }
  return { key: "text", label: "رد نصي" };
}

// ---- الطلب ----

// تقسيم اسم المنتج: "بلوفر نسائي - عنابي" ← الاسم + المتغير (اللون…).
export function splitItemName(name) {
  const s = String(name || "").trim();
  const idx = s.indexOf(" - ");
  if (idx <= 0) return { baseName: s, variant: null };
  return {
    baseName: s.slice(0, idx).trim(),
    variant: s.slice(idx + 3).trim() || null,
  };
}

export function toOrderSummary(order) {
  if (!order) return null;
  const totalRaw = Number(order.Total);
  const items = (Array.isArray(order.lineItems) ? order.lineItems : []).map(
    (item) => {
      const { baseName, variant } = splitItemName(
        item?.name || item?.title || "",
      );
      const quantity = Number(item?.quantity) || 1;
      const priceRaw = Number(item?.price);
      const price = Number.isFinite(priceRaw) ? priceRaw : null;
      return {
        name: item?.name || item?.title || "",
        baseName,
        variant,
        quantity,
        price,
        lineTotal: price != null ? price * quantity : null,
      };
    },
  );
  const address = [
    order["Shipping Address1"],
    order["Shipping City"],
    order["Shipping Province"],
  ]
    .filter(Boolean)
    .join("، ");
  return {
    id: order._docId || order.id || null,
    label: orderDisplayLabel(order, ""),
    number: order["Order Number"] ?? null,
    total: Number.isFinite(totalRaw) ? totalRaw : null,
    paymentMethod: paymentMethodLabel(order["Payment Method"]),
    address: address || null,
    createdAt: order["Created at"] || null,
    isTest: order.isTest === true,
    customerName: order["Billing Name"] || null,
    items,
  };
}

// ---- بناء المحادثات ----
//
// replies: مستندات whatsappReplies محللة (مع _id).
// statuses: مستندات whatsappStatuses محللة (مع _id).
// orders: طلبات بصيغة { ...fields, _docId } — الأحدث أولاً حسب
//   "Created at" كما يرجعها الاستعلام؛ يعاد ترتيبها هنا بمحلل متسامح
//   لأن الصيغ مختلطة.
// limit: أقصى عدد محادثات (50).
export function buildConversations({ replies, statuses, orders, limit = CONVERSATION_LIMIT }) {
  const safeReplies = Array.isArray(replies) ? replies : [];
  const safeStatuses = Array.isArray(statuses) ? statuses : [];
  const safeOrders = Array.isArray(orders) ? orders : [];

  // أحدث طلب لكل هاتف (بعد الترتيب بتاريخ الإنشاء تنازليًا).
  const sortedOrders = [...safeOrders].sort((a, b) => {
    const am = parseOrderCreatedMs(a?.["Created at"]);
    const bm = parseOrderCreatedMs(b?.["Created at"]);
    if (am == null && bm == null) return 0;
    if (am == null) return 1;
    if (bm == null) return -1;
    return bm - am;
  });
  const orderByPhone = new Map();
  for (const order of sortedOrders) {
    for (const raw of [order?.Phone, order?.["Shipping Phone"]]) {
      const phone = normalizePhoneForMatch(raw);
      if (phone && !orderByPhone.has(phone)) orderByPhone.set(phone, order);
    }
  }

  // الحالات مرتبة الأحدث أولاً، للربط بالهاتف عند غياب contextId.
  const sortedStatuses = [...safeStatuses].sort((a, b) =>
    String(b?.receivedAt || "").localeCompare(String(a?.receivedAt || "")),
  );
  const statusById = new Map(
    sortedStatuses.map((s) => [s?._id, s]).filter(([id]) => id),
  );
  const consumedStatusIds = new Set();

  const matchOrder = (from) => {
    const phone = normalizePhoneForMatch(from);
    if (!phone) return { order: null, phone };
    return { order: orderByPhone.get(phone) || null, phone };
  };

  const isTestConversation = (order, phone) =>
    (order ? order.isTest === true : false) || phone === DEFAULT_TEST_PHONE;

  const conversations = [];

  const sortedReplies = [...safeReplies].sort((a, b) =>
    String(b?.receivedAt || "").localeCompare(String(a?.receivedAt || "")),
  );

  for (const reply of sortedReplies) {
    let status = null;
    if (reply?.contextId && statusById.has(reply.contextId)) {
      status = statusById.get(reply.contextId);
      consumedStatusIds.add(status._id);
    } else {
      // الرد بلا contextId (رسالة نصية حرة مثلاً): يُربط بأحدث رسالة
      // مرسلة إلى نفس الهاتف، حتى لا تظهر الرسالة المرسلة كبطاقة
      // "في انتظار الرد" منفصلة عن الرد عليها.
      const phone = normalizePhoneForMatch(reply?.from);
      status =
        (phone
          ? sortedStatuses.find(
              (s) =>
                !consumedStatusIds.has(s?._id) &&
                normalizePhoneForMatch(s?.to) === phone,
            )
          : null) || null;
      if (status) consumedStatusIds.add(status._id);
    }

    const { order, phone } = matchOrder(reply?.from);
    conversations.push({
      id: reply?._id || reply?.id || null,
      kind: "reply",
      from: reply?.from || null,
      customerName: order?.["Billing Name"] || null,
      order: toOrderSummary(order),
      isTest: isTestConversation(order, phone),
      intent: reply?.intent || null,
      replyText: reply?.buttonText || reply?.text || null,
      replyReceivedAt: reply?.receivedAt || null,
      contextId: reply?.contextId || null,
      // معرّف سجل التسليم المرتبط بالرد. لرد نصي حر لا يوجد contextId،
      // فالربط بيحصل بالهاتف — والحقل ده هو اللي بيخلّي الحذف يشيل
      // السجل ده مع الرد، بدل ما ترجع بطاقة "في انتظار الرد".
      statusId: status?._id || null,
      status: status?.status || null,
      statusReceivedAt: status?.receivedAt || null,
      activityMs: Date.parse(reply?.receivedAt || "") || 0,
    });
  }

  // بطاقات "في انتظار الرد": رسائل تأكيد مرسلة عبر Cloud API لم يصل
  // عليها رد بعد (ولم تُستهلك بربطها برد).
  for (const status of sortedStatuses) {
    if (!status?._id || consumedStatusIds.has(status._id)) continue;
    const { order, phone } = matchOrder(status?.to);
    conversations.push({
      id: status._id,
      kind: "waiting",
      from: status?.to || null,
      customerName: order?.["Billing Name"] || null,
      order: toOrderSummary(order),
      isTest: isTestConversation(order, phone),
      intent: null,
      replyText: null,
      replyReceivedAt: null,
      contextId: status._id,
      statusId: status._id,
      status: status?.status || null,
      statusReceivedAt: status?.receivedAt || null,
      activityMs: Date.parse(status?.receivedAt || "") || 0,
    });
  }

  conversations.sort((a, b) => b.activityMs - a.activityMs);
  return conversations.slice(0, limit);
}
