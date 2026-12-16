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
// التعديلات (تغيير الحالة/الدفع/الحذف) ما زالت من المتصفح كما هي —
// كتابة الطلبات مسموحة في القواعد (create/update if true)،
// فهي تعمل للموظفين أصلًا. هذا المسار للقراءة فقط.

import { NextResponse } from "next/server";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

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
      return NextResponse.json({
        success: true,
        orders: rows.map((r) => ({ id: r.id, ...r.data })),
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
    return NextResponse.json({
      success: true,
      orders: rows.map((r) => ({ id: r.id, ...r.data })),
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
