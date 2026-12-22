// ============================================
// 🧾 طلبات الحساب — قراءة فقط
// ============================================
//
// المرحلة الأولى: لا مجموعات جديدة ولا أي كتابة. الطلبات تُقرأ من `Orders`
// بمطابقة الهاتف، داخل نافذة زمنية واحدة: **آخر ستة أشهر**، ولا شيء أقدم.
//
// لماذا نافذة ولا تاريخ إنشاء حساب: قرار إسلام في ٢٠٢٦-١٢-٢٢ — يرى العميل
// طلباته الستة أشهر الأخيرة، وما قبلها لا يظهر إطلاقًا. النافذة تحدّ التعرّض،
// والتعتيم يحدّ ما يُرى داخل النافذة.
//
// التعتيم: الطلب الأقدم من إنشاء الحساب (أي طلب سبق الحساب ولم يُطالَب به)
// يظهر **بلا رقم طلب وبلا حالة**: تاريخ وإجمالي فقط، لأنهما لا يعرّفان أحدًا
// ولا يُتيحان فعلًا. رقم الطلب هو مفتاح التتبع، فإخفاؤه يمنع صاحب رقم مُعاد
// استخدامه من الوصول إلى تفاصيل طلب ليس له. يُظهَر الرقم بعد إدخاله من
// بريد العميل (القرار «ب»).
//
// لا نستعلم بترتيب على `Created at` كي لا نعتمد على فهرس مركّب جديد؛ نقرأ
// بمطابقة الهاتف وحدها (فهرس حقل واحد، مستخدم أصلًا في الكود) ثم نرتّب في
// الذاكرة على ٢٠ صفًّا كحد أقصى.

import { serverOrderStore } from "@/lib/serverOrderStore";

// صفحة صغيرة عن قصد: كل صفحة تقرأ ١٠ مستندات فقط من `Orders`، لا كل طلبات
// العميل. الحساب الذي له ٦٠ طلبًا يكلّف ١٠ قراءات ليرى الأولى، و١٠ لكل صفحة
// بعدها — بدل ١٠٠ قراءة في كل زيارة.
export const ACCOUNT_ORDERS_PAGE_SIZE = 10;
// الحدّ الأعلى للصفحة الواحدة إن طلبت الواجهة أكبر (لا يزيد عن ٢٥).
export const ACCOUNT_ORDERS_MAX_PAGE_SIZE = 25;
export const ACCOUNT_ORDERS_LIMIT = 20;
// ١٨٢ يومًا = ستة أشهر بالسنة الميلادية المتوسطة (٣٦٥.٢٥ / ٢).
export const ACCOUNT_ORDERS_WINDOW_DAYS = 182;
const DAY_MS = 24 * 60 * 60 * 1000;

/** بداية النافذة: ستة أشهر قبل الآن. */
export function accountOrdersWindowStart(now = Date.now()) {
  return now - ACCOUNT_ORDERS_WINDOW_DAYS * DAY_MS;
}
export const CUSTOMERS_COLLECTION = "Customers";

/** يحوّل "YYYY-MM-DD HH:MM:SS" أو ISO إلى ميلي ثانية، أو null. */
export function parseOrderTime(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const parsed = Date.parse(raw.includes("T") ? raw : raw.replace(" ", "T"));
  return Number.isFinite(parsed) ? parsed : null;
}

/** تاريخ إنشاء الحساب لمستند العميل المرتبط بالهاتف، أو null. */
export async function readAccountCreatedAt(phone, { store = serverOrderStore } = {}) {
  if (!phone) return null;
  const record = await store.get(CUSTOMERS_COLLECTION, phone).catch(() => null);
  const value = record?.data?.accountCreatedAt;
  return typeof value === "string" && value ? value : null;
}

/**
 * طلبات الحساب: مطابقة الهاتف + بعد تاريخ إنشاء الحساب.
 * بترجع حقول العرض فقط، وبلا أي بيانات اتصال أو عنوان.
 */
/** صفّ عرض واحد — نفس القاعدة في المسارين: المرتّب والاحتياطي. */
function mapOrderRow(row, accountMs) {
  const createdAtMs = parseOrderTime(row.data?.["Created at"]);
  const orderNumber = Number.isSafeInteger(Number(row.data?.["Order Number"])) ? Number(row.data["Order Number"]) : null;
  // طلب سبق إنشاء الحساب: يبقى مرئيًا داخل النافذة، لكن بلا رقم وبلا حالة.
  const masked = accountMs !== null && createdAtMs !== null && createdAtMs < accountMs;
  return {
    id: row.id,
    orderNumber: masked ? null : orderNumber,
    createdAtMs,
    status: masked ? "" : String(row.data?.["Financial Status"] || ""),
    total: Number(row.data?.Total || 0),
    currency: String(row.data?.Currency || "EGP"),
    masked,
  };
}

/**
 * صفحة واحدة من طلبات الحساب، مرتّبة من الأحدث، بمؤشّر (cursor) للسطر التالي.
 * المؤشّر = { value: "Created at" للسطر الأخير, id: معرّفه }، ويُمرَّر كما هو
 * إلى `startAfter` في الاستعلام، فلا تُقرأ الصفحات السابقة ولا تُحتسب.
 *
 * يحتاج فهرسًا مركّبًا على (Phone ASC, Created at DESC) — مُعرَّف في
 * `firestore.indexes.json`. بدونه يفشل الاستعلام، لا يرجع نتائج ناقصة.
 */
export async function listAccountOrders({
  phone, accountCreatedAt, now = Date.now(), cursor = null,
  pageSize = ACCOUNT_ORDERS_PAGE_SIZE, hiddenIds = null, store = serverOrderStore,
} = {}) {
  if (!phone) return { orders: [], nextCursor: null };
  const windowStart = accountOrdersWindowStart(now);
  const accountMs = parseOrderTime(accountCreatedAt);
  const size = Math.min(Math.max(Number(pageSize) || ACCOUNT_ORDERS_PAGE_SIZE, 1), ACCOUNT_ORDERS_MAX_PAGE_SIZE);
  const hidden = hiddenIds instanceof Set ? hiddenIds : new Set();
  // الاستعلام المرتّب يحتاج فهرسًا مركّبًا (Phone + Created at). إن غاب الفهرس
  // أو رفض Firestore شكل الاستعلام، لا يجوز أن تسقط الصفحة كلها: نعود لقراءة
  // بالهاتف وحدها ونرتّب في الذاكرة. أسوأ حال: صفحة أولى بلا مؤشّر، لا خطأ ٥٠٠.
  let rows;
  try {
    rows = await store.query("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: phone }],
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: size,
      ...(cursor && cursor.value && cursor.id ? { startAfter: { value: cursor.value, id: cursor.id } } : {}),
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "account_orders_query_fallback", code: error?.code || "UNEXPECTED" }));
    const fallback = await store.query("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: phone }],
      limit: 100,
    });
    const ordered = fallback
      .map((row) => ({ row, at: parseOrderTime(row.data?.["Created at"]) }))
      .filter((entry) => entry.at !== null && entry.at >= windowStart && !hidden.has(entry.row.id))
      .sort((a, b) => b.at - a.at)
      .slice(0, size)
      .map((entry) => entry.row);
    return { orders: ordered.map((row) => mapOrderRow(row, accountMs)), nextCursor: null, fallback: true };
  }
  const mapped = rows
    .map((row) => mapOrderRow(row, accountMs))
    .filter((row) => row.createdAtMs !== null && row.createdAtMs >= windowStart)
    .filter((row) => !hidden.has(row.id))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  // المؤشّر من آخر سطر **قرأناه** لا آخر سطر عرضناه: الإخفاء يُسقط سطورًا من
  // الصفحة، فلو أخذنا المؤشّر من المعروض لتكرّرت سطور عند الصفحة التالية.
  const lastRead = rows[rows.length - 1];
  const lastReadMs = parseOrderTime(lastRead?.data?.["Created at"]);
  const nextCursor = rows.length === size && lastRead && lastReadMs !== null && lastReadMs > windowStart
    ? { value: String(lastRead.data["Created at"]), id: lastRead.id }
    : null;
  return { orders: mapped, nextCursor };
}
