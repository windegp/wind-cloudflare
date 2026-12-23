// ============================================
// 🧮 POST /api/admin/account-backfill — تعبئة رجعية لتاريخ إنشاء الحساب
// ============================================
//
// لماذا: `accountCreatedAt` كان يُكتب من مسار التسجيل وحده، ولا شيء يناديه؛
// فكل حساب دخل بـOTP بقي بلا تاريخ. بعد #265 صار يُختم عند الدخول، لكن
// الحسابات القائمة تحتاج تعبئة مرة واحدة قبل تفعيل قاعدة «الفشل المغلق»
// في #264 — وإلا اختفت طلباتها كلها.
//
// المصدر: **أقدم طلب** لهذا الهاتف. وهو اختيار إسلام: تاريخ الحساب = بداية
// تاريخه في المتجر.
//
// dryRun افتراضي: لا كتابة إلا بـ`dryRun: false` صراحةً. ومحدود بعدد عملاء
// لكل نداء، ويُرجع `nextOffset` لإكمال الدفعة التالية.
//
// ما لا يفعله: لا ينشئ مستندًا، ولا يدمج مستندين، ولا يمسّ أي طلب.

import { NextResponse } from "next/server";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { accountOrdersWindowStart, parseOrderTime, phoneVariants } from "@/lib/accountOrders";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const ORDERS_SCAN_LIMIT = 100;

const maskPhone = (phone) => (phone ? `${"•".repeat(Math.max(0, phone.length - 3))}${phone.slice(-3)}` : "");

function parseLimit(raw) {
  const value = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(value) || value < 1) return DEFAULT_LIMIT;
  return Math.min(value, MAX_LIMIT);
}

function parseOffset(raw) {
  const value = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(value, 10000);
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, "customers.edit");
  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401, headers: HEADERS },
    );
  }

  let body = {};
  try { body = await request.json(); } catch (_) { body = {}; }

  const dryRun = body?.dryRun !== false; // الافتراضي: قراءة فقط
  const limit = parseLimit(body?.limit);
  const offset = parseOffset(body?.offset);
  const now = Date.now();
  const windowStart = accountOrdersWindowStart(now);

  let rows;
  try {
    rows = await serverOrderStore.query("Customers", { limit, offset });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error?.code || "CUSTOMERS_READ_FAILED" },
      { status: 503, headers: HEADERS },
    );
  }

  const stats = {
    dryRun,
    offset,
    scanned: rows.length,
    alreadySet: 0,
    wouldStamp: 0,
    writes: 0,
    ordersUnmasked: 0,
    unresolved: { noPhone: 0, noOrders: 0, ambiguous: 0, writeFailed: 0 },
    samples: [],
    nextOffset: rows.length === limit ? offset + rows.length : null,
  };

  for (const row of rows) {
    const data = row?.data || {};
    if (typeof data.accountCreatedAt === "string" && data.accountCreatedAt) {
      stats.alreadySet += 1;
      continue;
    }
    const phone = normalizeAccountPhone(data.accountPhone || data.Phone || "");
    if (!phone) {
      stats.unresolved.noPhone += 1;
      stats.samples.push({ id: row.id, reason: "no_phone" });
      continue;
    }

    // تعارض: نفس الهاتف على أكثر من مستند ← دمج إداري، لا تخمين.
    let ambiguous = false;
    for (const value of phoneVariants(phone)) {
      const same = await serverOrderStore
        .query("Customers", { filters: [{ field: "Phone", op: "EQUAL", value }], limit: 2 })
        .catch(() => []);
      if (same.length > 1) { ambiguous = true; break; }
    }
    if (ambiguous) {
      stats.unresolved.ambiguous += 1;
      stats.samples.push({ id: row.id, reason: "ambiguous_customer_documents" });
      continue;
    }

    let oldestMs = null;
    let scannedOrders = [];
    for (const value of phoneVariants(phone)) {
      const page = await serverOrderStore
        .query("Orders", { filters: [{ field: "Phone", op: "EQUAL", value }], limit: ORDERS_SCAN_LIMIT })
        .catch(() => []);
      if (!page.length) continue;
      scannedOrders = page;
      for (const order of page) {
        const at = parseOrderTime(order?.data?.["Created at"]);
        if (at !== null && (oldestMs === null || at < oldestMs)) oldestMs = at;
      }
      break; // أول صيغة تُرجع طلبات هي صيغة المستندات
    }
    if (oldestMs === null) {
      stats.unresolved.noOrders += 1;
      stats.samples.push({ id: row.id, phone: maskPhone(phone), reason: "no_orders" });
      continue;
    }

    // كل طلب داخل النافذة صار غير معتَّم بعد التعبئة (تاريخ الحساب = أقدم طلب).
    stats.ordersUnmasked += scannedOrders.filter((order) => {
      const at = parseOrderTime(order?.data?.["Created at"]);
      return at !== null && at >= windowStart;
    }).length;
    stats.wouldStamp += 1;
    if (stats.samples.length < 5) {
      stats.samples.push({ id: row.id, phone: maskPhone(phone), reason: "would_stamp", accountCreatedAt: new Date(oldestMs).toISOString() });
    }

    if (dryRun) continue;

    try {
      await serverOrderStore.commit([{
        collection: "Customers",
        id: row.id,
        version: row.version,
        merge: true,
        data: { accountCreatedAt: new Date(oldestMs).toISOString(), accountPhone: phone },
      }]);
      stats.writes += 1;
    } catch (error) {
      stats.unresolved.writeFailed += 1;
      stats.samples.push({ id: row.id, reason: error?.code || "WRITE_FAILED" });
    }
  }

  console.error(JSON.stringify({
    event: "account_backfill",
    dryRun,
    scanned: stats.scanned,
    wouldStamp: stats.wouldStamp,
    writes: stats.writes,
  }));

  return NextResponse.json({ success: true, ...stats }, { headers: HEADERS });
}
