// ============================================
// 💬 WhatsApp replies — pure helpers for the admin page
// ============================================
//
// Builds the "conversations" the redesigned /admin/whatsapp page shows
// from four raw sources: customer replies (`whatsappReplies`), delivery
// statuses (`whatsappStatuses`), recent orders (`Orders`), and replies
// sent from the admin page (`whatsappSent`). No I/O here — the route
// owns the Firestore reads, so everything below is unit-testable in
// isolation.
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

// ---- نص رسالة التأكيد المرسلة: إعادة بناء القالب ----
//
// النص الدقيق للرسالة المرسلة غير محفوظ في أي مكان (سجلات التسليم
// تحفظ حالة التسليم فقط)، لكن القالب نفسه ثابت ومعتمد، ومعاملاته
// (رقم الطلب والإجمالي) معروفة من الطلب المرتبط — فالفقاعة الصادرة
// تُعاد بناؤها من القالب المعتمد بالظبط، لا تُخترع. النص هنا منسوخ
// حرفيًا من القالبين المعتمدين:
//   - English `wind_order_confirmation_v2` (en_US) — template id 1302727719291199
//   - Arabic `wind_order_confirmation_ar_v2` (ar) — template id 2238280787034306
//
// المصدر: تعريف القالبين المعتمدين كما يرجعه Meta WhatsApp Business API.
// النصان تحت نسخة حرفية من ذلك التعريف — بما في ذلك 👋 و"{{2}} EGP" /
// "{{2}} جنيه مصري" — وتمت مقارنتهما حرفًا بحرف مع التعريف في 2026-12-09.
// الرقمان أعلاه هما معرّف كل قالب في Meta: يُطابَق بهما النص في WhatsApp
// Manager أو عبر GET /{waba-id}/message_templates قبل أي تعديل عليه.
// لو تغيّر القالب في Meta، يُنقل التغيير إلى هنا في نفس الوقت؛ وإلا عرضت
// الفقاعة نصًا قديمًا على أنه ما أُرسل — وهذا سبب وجود هذا التعليق.
// القالب نفسه يحتوي "#" قبل {{1}}، فيُمرَّر رقم الطلب مجردًا؛ و{{2}}
// هو الإجمالي كرقم مجرد — القالب يضيف "EGP" / "جنيه مصري".
// بلا طلب مرتبط (رسائل تجريبية مثلاً) لا توجد معاملات، فلا فقاعة —
// وتظل الصفحة تعرض الملخص الواقعي.
//
// لغة الرسالة الصادرة تُستدل من الرد: buttonId هو نص الزر نفسه في
// قوالب Meta (انظر BUTTON_INTENT_MAP في whatsappWebhook.js)،
// فيشفّر اللغة. بلا رد (بطاقة انتظار) أو رد رقمي/نصي حر، الافتراضي
// العربية — تأكيدات إسلام اليدوية عربية، وهي لغة الواجهة. هذا
// استدلال موثّق، لا حقيقة مؤكدة من Meta.

export const ORDER_CONFIRM_TEMPLATES = {
  en: {
    header: "Confirming your order from WIND",
    body: "Hello! 👋\nThank you for shopping with WIND\n\nWe just want to confirm that you'll be available to receive your order #{{1}} totaling {{2}} EGP at the address you provided.\n\nPlease tap Confirm if you'd like us to ship your order now, or Cancel if you placed it by mistake.\nWe'll hold your order until you confirm.",
    buttons: ["Confirm", "Cancel"],
  },
  ar: {
    header: "تأكيد طلبك من WIND Shopping",
    body: "مرحباً! 👋\nشكراً لتسوقك مع WIND\n\nنود فقط التأكد من أنك ستكون متاحاً لاستلام طلبك رقم #{{1}} بإجمالي {{2}} جنيه مصري على العنوان الذي قدمته.\n\nيرجى الضغط على \"تأكيد\" إذا كنت ترغب في أن نقوم بشحن طلبك الآن، أو \"إلغاء\" إذا قمت بطلبه عن طريق الخطأ.\nسنحتفظ بطلبك حتى تؤكده.",
    buttons: ["تأكيد", "إلغاء"],
  },
};

const EN_BUTTON_LABELS = new Set(["Confirm", "Cancel"]);
const AR_BUTTON_LABELS = new Set(["تأكيد", "إلغاء"]);

// "en" أو "ar": لغة القالب الذي أُرسلت به رسالة التأكيد، مستدلة
// من زر الرد (buttonId أولاً، ثم نص الرد)، والعربية افتراضيًا.
export function detectOutgoingLanguage(conversation) {
  const raw = String(
    conversation?.buttonId || conversation?.replyText || "",
  ).trim();
  if (EN_BUTTON_LABELS.has(raw)) return "en";
  if (AR_BUTTON_LABELS.has(raw)) return "ar";
  return "ar";
}

// إعادة بناء الرسالة الصادرة من الطلب المرتبط والقالب المعتمد:
// { language, header, body, buttons, tapped, status,
//   statusReceivedAt } — أو null بلا طلب/رقم/إجمالي صالح.
// tapped: مؤشر الزر الذي ضغطه العميل (0 تأكيد، 1 إلغاء)، أو null.
export function reconstructOutgoing(conversation) {
  const order = conversation?.order || null;
  if (!order) return null;
  let number = null;
  if (order.number != null && String(order.number).trim() !== "") {
    number = String(order.number);
  } else if (order.label) {
    const fromLabel = String(order.label).replace(/^#/, "").trim();
    if (fromLabel) number = fromLabel;
  }
  const total = order.total;
  if (!number || total == null || !Number.isFinite(Number(total))) {
    return null;
  }
  const language = detectOutgoingLanguage(conversation);
  const template = ORDER_CONFIRM_TEMPLATES[language];
  const body = template.body
    .replace("{{1}}", number)
    .replace("{{2}}", String(total));
  let tapped = null;
  if (conversation?.intent === "confirm") tapped = 0;
  else if (conversation?.intent === "cancel") tapped = 1;
  return {
    language,
    header: template.header,
    body,
    buttons: [...template.buttons],
    tapped,
    status: conversation?.status || null,
    statusReceivedAt: conversation?.statusReceivedAt || null,
  };
}

const INTENT_WORD = {
  en: { confirm: "Confirm", cancel: "Cancel", reschedule: "Reschedule" },
  ar: { confirm: "تأكيد", cancel: "إلغاء", reschedule: "تغيير الموعد" },
};

// كلمة الرد المعروضة في الفقاعة الواردة: نص الرد نفسه كما وصل،
// والرد الرقمي (1/2/3) بلا نص يُعرض كلمة قصده بلغة الرسالة الصادرة.
export function incomingReplyWord(conversation) {
  const language = detectOutgoingLanguage(conversation);
  const text = String(conversation?.replyText || "").trim();
  if (!text || /^[123]$/.test(text)) {
    const word = INTENT_WORD[language]?.[conversation?.intent];
    if (word) return word;
    return text || "—";
  }
  return text;
}

// ---- بناء المحادثات ----
//
// replies: مستندات whatsappReplies محللة (مع _id).
// statuses: مستندات whatsappStatuses محللة (مع _id).
// orders: طلبات بصيغة { ...fields, _docId } — الأحدث أولاً حسب
//   "Created at" كما يرجعها الاستعلام؛ يعاد ترتيبها هنا بمحلل متسامح
//   لأن الصيغ مختلطة.
// sent: مستندات whatsappSent محللة (مع _id) — ردود مرسلة من صفحة
//   الأدمن عبر POST /api/admin/whatsapp/reply؛ تُربط بالمحادثة عبر
//   conversationId وتُعرض كفقاعات صادرة إضافية.
// limit: أقصى عدد محادثات (50).
export function buildConversations({ replies, statuses, orders, sent, limit = CONVERSATION_LIMIT }) {
  const safeReplies = Array.isArray(replies) ? replies : [];
  const safeStatuses = Array.isArray(statuses) ? statuses : [];
  const safeOrders = Array.isArray(orders) ? orders : [];
  const safeSent = Array.isArray(sent) ? sent : [];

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

  // الردود المرسلة من الأدمن (whatsappSent): تُربط بالمحادثة عبر
  // conversationId — معرّفها هو معرّف مستند الرد (wamid) أو معرّف
  // سجل التسليم (بطاقة الانتظار). حالة التسليم من خريطة الحالات
  // بنفس معرّف الرسالة (wamid)، فتعمل العلامات بلا تغيير في الـ
  // webhook. مرتبة الأقدم أولاً داخل كل محادثة.
  //
  // وسجل تسليم الرد المرسل نفسه يُستهلك هنا عمدًا: بلا ذلك يظهر
  // كـ "بطاقة في انتظار الرد" جديدة لنفس العميل بعد كل رد من
  // الأدمن — البطاقة للرسائل المرسلة التي لم يُرد عليها بعد،
  // والرد المرسل ليس رسالة تأكيد تنتظر ردًا. الاستهلاك يمنعه أيضًا
  // من ربط رد نصي حر لاحق بحالة الرد المرسل بدل حالة التأكيد.
  const sentByConversation = new Map();
  for (const s of safeSent) {
    const cid = s?.conversationId;
    if (!cid) continue;
    const entry = {
      id: s?._id || s?.id || null,
      text: s?.text || "",
      sentAt: s?.sentAt || null,
      sentBy: s?.sentBy || null,
      status: null,
      statusReceivedAt: null,
    };
    const st = entry.id ? statusById.get(entry.id) : null;
    if (st) {
      entry.status = st.status || null;
      entry.statusReceivedAt = st.receivedAt || null;
    }
    if (entry.id) consumedStatusIds.add(entry.id);
    if (!sentByConversation.has(cid)) sentByConversation.set(cid, []);
    sentByConversation.get(cid).push(entry);
  }
  for (const list of sentByConversation.values()) {
    list.sort((a, b) =>
      String(a.sentAt || "").localeCompare(String(b.sentAt || "")),
    );
  }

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
    const conv = {
      id: reply?._id || reply?.id || null,
      kind: "reply",
      from: reply?.from || null,
      customerName: order?.["Billing Name"] || null,
      order: toOrderSummary(order),
      isTest: isTestConversation(order, phone),
      intent: reply?.intent || null,
      replyText: reply?.buttonText || reply?.text || null,
      // معرّف الزر المضغوط (هو نص الزر نفسه في قوالب Meta) — منه
      // تُستدل لغة القالب المُرسل؛ انظر detectOutgoingLanguage.
      buttonId: reply?.buttonId || null,
      replyReceivedAt: reply?.receivedAt || null,
      contextId: reply?.contextId || null,
      // معرّف سجل التسليم المرتبط بالرد. لرد نصي حر لا يوجد contextId،
      // فالربط بيحصل بالهاتف — والحقل ده هو اللي بيخلّي الحذف يشيل
      // السجل ده مع الرد، بدل ما ترجع بطاقة "في انتظار الرد".
      statusId: status?._id || null,
      status: status?.status || null,
      statusReceivedAt: status?.receivedAt || null,
      activityMs: Date.parse(reply?.receivedAt || "") || 0,
    };
    // الرسالة الصادرة معاد بناؤها من الطلب المرتبط والقالب المعتمد
    // (أو null بلا طلب مرتبط — فتعرض الصفحة الملخص الواقعي).
    conv.outgoing = reconstructOutgoing(conv);
    conversations.push(conv);
  }

  // بطاقات "في انتظار الرد": رسائل تأكيد مرسلة عبر Cloud API لم يصل
  // عليها رد بعد (ولم تُستهلك بربطها برد).
  for (const status of sortedStatuses) {
    if (!status?._id || consumedStatusIds.has(status._id)) continue;
    const { order, phone } = matchOrder(status?.to);
    const conv = {
      id: status._id,
      kind: "waiting",
      from: status?.to || null,
      customerName: order?.["Billing Name"] || null,
      order: toOrderSummary(order),
      isTest: isTestConversation(order, phone),
      intent: null,
      replyText: null,
      buttonId: null,
      replyReceivedAt: null,
      contextId: status._id,
      statusId: status._id,
      status: status?.status || null,
      statusReceivedAt: status?.receivedAt || null,
      activityMs: Date.parse(status?.receivedAt || "") || 0,
    };
    // بلا رد تُستدل اللغة افتراضيًا (العربية)؛ الفقاعة كاملة عند
    // وجود طلب مرتبط، وإلا الملخص الواقعي.
    conv.outgoing = reconstructOutgoing(conv);
    conversations.push(conv);
  }

  conversations.sort((a, b) => b.activityMs - a.activityMs);
  for (const conv of conversations) {
    // A reply sent from a waiting card is stored under the delivery
    // status id; once the customer answers, the conversation is
    // re-keyed by the inbound reply id, so attach via statusId too —
    // otherwise the sent bubble disappears after refresh (Codex
    // review on PR #135). Waiting cards have id === statusId, so the
    // second lookup is a harmless duplicate there.
    const merged = [];
    const seenIds = new Set();
    for (const key of [conv.id, conv.statusId]) {
      if (!key) continue;
      for (const entry of sentByConversation.get(key) || []) {
        if (entry?.id) {
          if (seenIds.has(entry.id)) continue;
          seenIds.add(entry.id);
        }
        merged.push(entry);
      }
    }
    merged.sort((a, b) =>
      String(a.sentAt || "").localeCompare(String(b.sentAt || "")),
    );
    conv.sentReplies = merged;
  }
  return conversations.slice(0, limit);
}
