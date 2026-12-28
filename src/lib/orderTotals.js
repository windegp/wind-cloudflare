import { isCountedOrder } from "@/lib/liveStats";
import { orderKind, ORDER_KINDS } from "@/lib/ordersListState";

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
export const DERIVE_PAGE_SIZE = 500;
export const DERIVE_MAX_PAGES = 200;

export async function deriveOrderTotals({ store, pageSize = DERIVE_PAGE_SIZE, maxPages = DERIVE_MAX_PAGES } = {}) {
  let orders = 0;
  let sales = 0;
  let pages = 0;
  let complete = true;
  let cursor = null;

  for (;;) {
    const rows = await store.query("Orders", {
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: pageSize,
      ...(cursor ? { startAfter: cursor } : {}),
    });
    for (const row of rows) {
      const data = row?.data || {};
      if (!isCountedOrder(data)) continue;
      // مسودة صار لها طلب حقيقي = مستند تاني لنفس الطلب، مش طلب جديد.
      const kind = orderKind(data);
      if (kind !== ORDER_KINDS.ORDER) continue;
      if (String(row.id || "").startsWith("WIND-A-")) continue;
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

  return { orders, sales: Math.round(sales * 100) / 100, complete, scannedPages: pages };
}
