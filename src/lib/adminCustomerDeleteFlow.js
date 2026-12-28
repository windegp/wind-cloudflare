// ============================================
// 🧭 توجيه حذف العميل في صفحة الأدمن
// ============================================
//
// الصفحة فيها مسارين للحذف:
//   • مستند عميل واحد → `/api/admin/customers/{id}/delete` (مستند العميل فقط،
//     والطلبات تفضل)، بعد كتابة الإيميل/التليفون للتأكيد.
//   • أكتر من عميل → الحذف العام القديم `/api/admin/customers/bulk-delete`
//     (بيرفض أي عميل عنده طلبات).
//
// المشكلة اللي الملف ده بيمنعها: اختيار عميل واحد والضغط على زر الحذف
// الجماعي كان بيروح للمسار العام، فيطلع «لم يتم اختيار عملاء» أو «عنده
// طلبات سابقة» بدل حذف مستند العميل. القواعد هنا صريحة: اختيار واحد =
// مسار المستند الواحد، مهما كان الزر اللي اتضغط.

export const SINGLE_DELETE_ROUTE = "/api/admin/customers";
export const BULK_DELETE_ROUTE = "/api/admin/customers/bulk-delete";

/**
 * نوع الحركة حسب عدد المختارين:
 *   none   — مفيش اختيار: الواجهة ترفض بلا أي طلب
 *   single — عميل واحد: مسار المستند الواحد
 *   bulk   — اتنين أو أكتر: الحذف العام (بحدوده وقواعده)
 */
export function deleteModeForSelection(ids = []) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!list.length) return "none";
  if (list.length === 1) return "single";
  return "bulk";
}

/**
 * الهدف من صف العميل: المعرّف اللي بيتحذف (معرّف المستند) والمعرّف اللي
 * بيتكتب للتأكيد (إيميل، وإلا تليفون، وإلا المعرّف نفسه).
 * بيرجّع null لو مفيش أي معرّف يصلح للتأكيد — والواجهة بتقول للمستخدم
 * بدل ما تبعت طلب ناقص.
 */
export function singleDeleteTarget(customer) {
  if (!customer || !customer.id) return null;
  const identifier = String(
    customer.Email || customer.email
    || String(customer.Phone || customer.phone || "").replace(/[^0-9]/g, "")
    || customer.id,
  ).trim();
  if (!identifier) return null;
  const name = `${customer["First Name"] || ""} ${customer["Last Name"] || ""}`.trim() || customer.id;
  return {
    id: String(customer.id),
    identifier,
    name,
    // عدّاد المستند للعرض في التأكيد فقط — العدد ده ما بيمنعش الحذف أبدًا.
    orders: Number(customer["Total Orders"] || 0) || 0,
  };
}

/** طلب الحذف الفعلي لمستند عميل واحد (نفس شكل `adminFetch`). */
export function singleDeleteRequest(target) {
  return {
    url: `${SINGLE_DELETE_ROUTE}/${encodeURIComponent(target.id)}/delete`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: target.identifier }),
    },
  };
}
