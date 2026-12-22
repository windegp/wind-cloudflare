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
export async function listAccountOrders({ phone, accountCreatedAt, now = Date.now(), store = serverOrderStore, limit = ACCOUNT_ORDERS_LIMIT } = {}) {
  if (!phone) return [];
  const windowStart = accountOrdersWindowStart(now);
  const accountMs = parseOrderTime(accountCreatedAt);
  const rows = await store.query("Orders", {
    filters: [{ field: "Phone", op: "EQUAL", value: phone }],
    limit: 100,
  });
  return rows
    .map((row) => {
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
    })
    .filter((row) => row.createdAtMs !== null && row.createdAtMs >= windowStart)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, limit);
}
