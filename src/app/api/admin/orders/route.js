// ============================================
// 📦 ADMIN ORDERS API — قائمة الطلبات للموظفين
// ============================================
//
// صفحة الطلبات كانت تقرأ Firestore مباشرة من المتصفح،
// وقواعد Firestore الحيّة تسمح بهذه القراءة للمالك فقط،
// فكان كل موظف — حتى بدور أدمن — يرى قائمة فاضية.
// القراءة هنا تتم عبر Service Account (serverOrderStore)
// فتتخطى القواعد؛ والأدوار تُفرض بـ verifyAdminPermission
// (orders.view) فقط — بلا أي تغيير في الـ Rules.
//
//   GET ?tab=wind|shopify|all|abandoned&limit&(offset | afterCreated&afterId)
//       -> طلبات مرتبة بـ "Created at" تنازليًا (نفس ترتيب الصفحة)
//   GET ?email=.. / ?phone=..
//       -> بحث عن طلبات عميل واحد (تستخدمه صفحة العملاء عند الحذف؛
//          كانت تقرأها من المتصفح أيضًا فتُرفض للموظفين)
//
// التعديلات (تغيير الحالة/الدفع/الحذف) صارت على السيرفر أيضًا:
//   PATCH /api/admin/orders/[id]        و  POST /api/admin/orders/bulk-delete
// لأن الكتابة العامة على Orders أُغلقت في القواعد (v4).

import { NextResponse } from "next/server";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { orderKind, ORDER_KINDS } from "@/lib/ordersListState";

export const dynamic = "force-dynamic";

const TABS = ["wind", "shopify", "all", "abandoned"];

function parseLimit(value, fallback, max) {
  const n = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function parseOffset(value) {
  const n = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 10000);
}

// عدد أقصى من القراءات لكل صفحة عند فحص المسودات المؤجّلة.
const MAX_DRAFT_LOOKUPS = 20;

/**
 * تصنيف واحد يشاركه الخادم والصفحة (`orderKind`): طلب حقيقي، سلة متروكة،
 * مسودة محوَّلة، أو محذوف. `tab=abandoned` يُظهر السلات وحدها، وتبويبات
 * الطلبات تُظهر الطلبات وحدها، والمسودة المحوَّلة لا تُعرض في أي منهما.
 */
function keepsRow(row, tab) {
  const kind = orderKind(row?.data || {});
  if (kind === ORDER_KINDS.DELETED || kind === ORDER_KINDS.CONVERTED) return false;
  if (tab === "abandoned") return kind === ORDER_KINDS.ABANDONED;
  return kind === ORDER_KINDS.ORDER;
}

/**
 * السلة المتروكة المؤجّلة التي صار طلبها الحقيقي موجودًا لا تُعرض كسلة متروكة.
 *
 * المسودة تُكتب تحت رقم مشتق `WIND-A-…` وتحمل `attemptOrderId` لرقم المحاولة،
 * والمحاولة تنشئ طلبها تحت رقمها بـ`create: true`. فوجود مستند المحاولة بحالة
 * غير `abandoned` يعني أن العميل أكمل الشراء — والصفّ ليس سلة متروكة.
 *
 * قراءة فقط، وبلا مسّ مسار الدفع. أي فشل قراءة يُبقي الصف ظاهرًا: لا نخفي
 * بلا دليل.
 */
async function hideConvertedDrafts(rows) {
  const candidates = rows.filter((row) => typeof row.data?.attemptOrderId === "string"
    && String(row.data?.["Financial Status"] || "").toLowerCase() === "abandoned");
  if (!candidates.length) return rows;
  const converted = new Set();
  for (const row of candidates.slice(0, MAX_DRAFT_LOOKUPS)) {
    try {
      const attempt = await serverOrderStore.get("Orders", row.data.attemptOrderId);
      const status = String(attempt?.data?.["Financial Status"] || "").toLowerCase();
      if (attempt && status !== "abandoned") converted.add(row.id);
    } catch (_) {
      // قراءة فاشلة: نُبقي الصف
    }
  }
  return converted.size ? rows.filter((row) => !converted.has(row.id)) : rows;
}

function authError(auth) {
  const status = auth.status === 403 ? 403 : 401;
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status },
  );
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) return authError(auth);

  const { searchParams } = new URL(request.url);
  const limit = parseLimit(searchParams.get("limit"), 20, 500);
  const offset = parseOffset(searchParams.get("offset"));
  const email = (searchParams.get("email") || "").trim().toLowerCase();
  const phone = (searchParams.get("phone") || "").trim();

  try {
    // وضع البحث: كل طلبات عميل واحد بالإيميل أو التليفون.
    // المستهلك الوحيد هو صفحة العملاء عند الحذف، ومحتاجة تشوف كل الصفوف
    // (مش صف واحد) عشان تفرّق بين سلة متروكة وطلب حقيقي قبل ما تمسح.
    if (email || phone) {
      const field = email ? "Email" : "Phone";
      const value = email || phone;
      const searchLimit = parseLimit(searchParams.get("limit"), 50, 200);
      const rows = await serverOrderStore.query("Orders", {
        filters: [{ field, op: "EQUAL", value }],
        limit: searchLimit,
      });
      // المسودة المتروكة مش طلب: نفس تصفية `keepsRow`، عشان البحث ما
      // يعرضش صفين لنفس الشحنة. `includeDrafts=1` لصفحة العملاء فقط
      // (محتاجة تشوف المسودة عشان تمسحها مع العميل).
      const includeDrafts = searchParams.get("includeDrafts") === "1";
      const matched = includeDrafts
        ? rows
        : rows.filter((row) => orderKind(row?.data || {}) !== ORDER_KINDS.ABANDONED);
      return NextResponse.json({
        success: true,
        orders: matched.map((r) => ({ ...r.data, id: r.id })),
        hasMore: rows.length === searchLimit,
        nextOffset: offset,
      });
    }

    const tab = TABS.includes(searchParams.get("tab"))
      ? searchParams.get("tab")
      : "wind";
    const filters = [];
    if (tab === "wind") {
      filters.push({ field: "data_source", op: "EQUAL", value: "WIND_Web" });
    } else if (tab === "shopify") {
      filters.push({ field: "data_source", op: "EQUAL", value: "Shopify_Import" });
    }
    // "all" و "abandoned" بلا فلتر data_source؛ والصفحة تفرّق السلات
    // المتروكة محليًا كما كانت تفعل مع استعلام المتصفح.

    // Cursor paging (preferred): afterCreated + afterId = last row of the
    // previous page. Exactly `limit` reads per page, no overlap. Rows always
    // sort by (Created at, id) so equal timestamps keep a stable order.
    // `offset` stays for the export loop and old callers.
    const afterCreated = searchParams.get("afterCreated");
    const afterId = searchParams.get("afterId");
    const useCursor = afterCreated !== null && afterId !== null;
    const rows = await serverOrderStore.query("Orders", {
      ...(filters.length ? { filters } : {}),
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit,
      ...(useCursor ? { startAfter: { value: afterCreated, id: afterId } } : { offset }),
    });
    const last = rows[rows.length - 1];
    // الصفحة والمؤشّر من الصفوف الخام (فلا تتغيّر حدود الترقيم بالتصفية)،
    // والقائمة المعروضة بعد التصنيف: كل مستند في مكان واحد.
    // السلات المتروكة: المسودة التي صار لها طلب حقيقي تُستبعد بقراءة المحاولة.
    const kept = rows.filter((row) => keepsRow(row, tab));
    const visible = tab === "abandoned" ? await hideConvertedDrafts(kept) : kept;
    return NextResponse.json({
      success: true,
      orders: visible.map((r) => ({ id: r.id, ...r.data })),
      hasMore: rows.length === limit,
      nextOffset: offset + rows.length,
      nextCursor: last && typeof last.data?.["Created at"] === "string"
        ? { afterCreated: last.data["Created at"], afterId: last.id }
        : null,
    });
  } catch (error) {
    console.error("[admin/orders] list failed:", error?.message || error);
    return NextResponse.json(
      { success: false, error: "orders_list_failed" },
      { status: 500 },
    );
  }
}
