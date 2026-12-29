import { isCountedOrder } from "@/lib/liveStats";

/**
 * «إجمالي الطلبات» من المستندات نفسها، مش من عدّاد مخزَّن يقدر ينحرف.
 *
 * نفس قواعد `isCountedOrder` المستخدمة في اللايف: بيستثني المحذوف،
 * والمسودة المتروكة، والدفع المعلّق، والطلب التجريبي، و`DRAFT-`،
 * **والمسودة المحوَّلة** (`Financial Status: "converted"`، أو مستند
 * `WIND-A-…`) — وهي اللي كانت بتخلّي كل طلب يتعدّ مرتين.
 * بيقرأ بصفحات بمؤشّر (Created at, id) زي تصدير الطلبات، وبيقف عند سقف
 * آمن بدل ما يلفّ للأبد.
 */
// تكلفة الفحص: كل مستند راجع = قراءة واحدة. السقف هنا مقصود عشان
// «إجمالي الطلبات» ما يبقاش فحصًا مفتوحًا: ١٠ صفحات × ٥٠٠ = ٥٠٠٠ قراءة كحد أقصى.
export const DERIVE_PAGE_SIZE = 500;
export const DERIVE_MAX_PAGES = 10;
// ذاكرة قصيرة داخل نفس الـisolate: اللوحة بتفتح «الكل» عند الطلب،
// والذاكرة دي (٦٠ ثانية) تمنع تكرار الفحص عند التحديث المتكرر.
const MEMO_MS = 60 * 1000;
let memo = { at: 0, value: null };

/** للاختبارات فقط: تفريغ الذاكرة القصيرة. */
export function resetOrderTotalsMemo() { memo = { at: 0, value: null }; }

export async function deriveOrderTotals({ store, pageSize = DERIVE_PAGE_SIZE, maxPages = DERIVE_MAX_PAGES, now = Date.now() } = {}) {
  if (memo.value && now - memo.at < MEMO_MS) return { ...memo.value, cached: true };
  let orders = 0;
  let sales = 0;
  let pages = 0;
  let readCount = 0;
  let complete = true;
  let cursor = null;

  for (;;) {
    const rows = await store.query("Orders", {
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: pageSize,
      ...(cursor ? { startAfter: cursor } : {}),
    });
    readCount += rows.length;
    for (const row of rows) {
      const data = row?.data || {};
      // نفس تعريف الطلب الواحد المستخدم في اللوحة واللايف.
      if (!isCountedOrder(data)) continue;
      orders += 1;
      sales += Number(data.Total || 0) || 0;
    }
    pages += 1;
    if (rows.length < pageSize) break;
    const last = rows[rows.length - 1];
    const created = last?.data?.["Created at"];
    if (typeof created !== "string" || !created) break;
    cursor = { value: created, id: last.id };
    if (pages >= maxPages) { complete = false; break; }
  }

  const result = {
    orders,
    sales: Math.round(sales * 100) / 100,
    complete,
    scannedPages: pages,
    reads: readCount,
    cached: false,
  };
  memo = { at: now, value: result };
  return result;
}
