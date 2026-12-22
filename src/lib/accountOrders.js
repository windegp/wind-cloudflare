// ============================================
// 🧾 طلبات الحساب — قراءة فقط
// ============================================
//
// المرحلة الأولى: لا مجموعات جديدة ولا أي كتابة. الطلبات تُقرأ من `Orders`
// بمطابقة الهاتف، ومقيّدة بحدّ زمني هو تاريخ إنشاء الحساب.
//
// الحدّ الزمني مقصود وليس احتياطًا: الهاتف يثبت السيطرة عليه الآن، لا ملكية
// طلبات قديمة. رقم أُعيد استخدامه كان لشخص آخر، فربط كل الطلبات القديمة به
// يعرض اسمه وعنوانه وإجمالياته لصاحب الرقم الجديد. الطلبات الأقدم من إنشاء
// الحساب تُطالَب برقم الطلب في مرحلة لاحقة، وهذا قرار إسلام (ب).
//
// لا نستعلم بترتيب على `Created at` كي لا نعتمد على فهرس مركّب جديد؛ نقرأ
// بمطابقة الهاتف وحدها (فهرس حقل واحد، مستخدم أصلًا في الكود) ثم نرتّب في
// الذاكرة على ٢٠ صفًّا كحد أقصى.

import { serverOrderStore } from "@/lib/serverOrderStore";

export const ACCOUNT_ORDERS_LIMIT = 20;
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
export async function listAccountOrders({ phone, since, store = serverOrderStore, limit = ACCOUNT_ORDERS_LIMIT } = {}) {
  if (!phone) return [];
  const sinceMs = parseOrderTime(since);
  if (sinceMs === null) return [];
  const rows = await store.query("Orders", {
    filters: [{ field: "Phone", op: "EQUAL", value: phone }],
    limit: 100,
  });
  return rows
    .map((row) => {
      const createdAtMs = parseOrderTime(row.data?.["Created at"]);
      return {
        id: row.id,
        orderNumber: Number.isSafeInteger(Number(row.data?.["Order Number"])) ? Number(row.data["Order Number"]) : null,
        createdAtMs,
        status: String(row.data?.["Financial Status"] || ""),
        total: Number(row.data?.Total || 0),
        currency: String(row.data?.Currency || "EGP"),
      };
    })
    .filter((row) => row.createdAtMs !== null && row.createdAtMs >= sinceMs)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, limit);
}
