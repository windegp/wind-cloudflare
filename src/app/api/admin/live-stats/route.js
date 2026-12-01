import { serverOrderStore } from "@/lib/serverOrderStore";
import { parseDateToMs, getCairoDateStr } from "@/lib/analytics-helpers";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { classifyCustomers, isCountedOrder, phoneVariants } from "@/lib/liveStats";

export const dynamic = "force-dynamic";

const pad = n => String(n).padStart(2, "0");

function cairoDayStrings() {
  const [y, m, d] = getCairoDateStr(new Date()).split("-").map(Number);
  const noon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const fmt = dt => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  const yesterday = new Date(noon);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return { today: fmt(noon), yesterday: fmt(yesterday) };
}

// Same order rules as dashboard-stats: no deleted, abandoned or draft orders.
async function ordersForDay(dateStr) {
  const out = { orders: 0, sales: 0, provinces: [], list: [] };
  try {
    const rows = await serverOrderStore.query("Orders", {
      filters: [
        { field: "Created at", op: "GREATER_THAN_OR_EQUAL", value: `${dateStr} 00:00:00` },
        { field: "Created at", op: "LESS_THAN_OR_EQUAL", value: `${dateStr} 23:59:59` },
      ],
    });
    for (const { data: o } of rows) {
      if (!o) continue;
      const ms = parseDateToMs(o["Created at"]);
      if (Number.isNaN(ms)) continue;
      if (!isCountedOrder(o)) continue;
      out.orders++;
      out.list.push({ name: String(o.Name || ""), email: o.Email, phone: o.Phone || o["Shipping Phone"], ms });
      const totalStr = o.Total != null ? String(o.Total).replace(/[^0-9.\-]/g, "") : "";
      const total = totalStr && totalStr !== "-" ? parseFloat(totalStr) || 0 : 0;
      out.sales += total;
      out.provinces.push(String(o["Shipping Province"] || ""));
    }
  } catch (err) {
    console.error(`[live-stats] orders query failed: ${err.code || err.message}`);
    out.failed = true;
  }
  return out;
}

// An earlier real order (not one of today's) with the same email or phone.
// Single-field equality reads only, so no composite index is needed.
async function hasEarlierOrder({ email, phone }, todayNames) {
  const probes = [];
  if (email) probes.push({ field: "Email", value: email });
  for (const v of phoneVariants(phone)) probes.push({ field: "Phone", value: v });
  const results = await Promise.all(
    probes.map(p => serverOrderStore.query("Orders", {
      filters: [{ field: p.field, op: "EQUAL", value: p.value }],
      limit: 50,
    })),
  );
  return results.some(rows => rows.some(({ data: o }) =>
    o && isCountedOrder(o) && !todayNames.has(String(o.Name || "")),
  ));
}

async function dayDoc(dateStr) {
  try {
    const doc = await serverOrderStore.getData("visitor_days", dateStr);
    return doc || null;
  } catch (err) {
    console.error(`[live-stats] visitor_days read failed: ${err.code || err.message}`);
    return null;
  }
}

/**
 * Admin Live View numbers that RTDB does not hold: today/yesterday sessions
 * (visitor_days, written by /api/track/visit), orders and sales, new vs
 * returning customers, and the governorates of today's orders.
 */
export async function GET(request) {
  const auth = await verifyAdminPermission(request, PERMISSIONS.DASHBOARD_VIEW);
  if (!auth.ok) {
    return Response.json(
      { success: false, error: auth.status === 403 ? "Forbidden" : "Unauthorized" },
      { status: auth.status || 401 },
    );
  }

  const { today, yesterday } = cairoDayStrings();
  const [todayDoc, yesterdayDoc, todayOrders, yesterdayOrders] = await Promise.all([
    dayDoc(today),
    dayDoc(yesterday),
    ordersForDay(today),
    ordersForDay(yesterday),
  ]);

  const todayNames = new Set(todayOrders.list.map(o => o.name));
  let customers = null;
  if (!todayOrders.failed) {
    try {
      customers = await classifyCustomers(todayOrders.list, k => hasEarlierOrder(k, todayNames));
    } catch (err) {
      console.error(`[live-stats] customer classification failed: ${err.code || err.message}`);
    }
  }

  const num = v => (Number(v) > 0 ? Number(v) : 0);
  return Response.json(
    {
      success: true,
      date: today,
      today: {
        sessions: num(todayDoc?.count),
        orders: todayOrders.orders,
        customers,
        sales: Math.round(todayOrders.sales),
        provinces: todayOrders.provinces,
      },
      yesterday: {
        sessions: num(yesterdayDoc?.count),
        orders: yesterdayOrders.orders,
        sales: Math.round(yesterdayOrders.sales),
      },
      partial: Boolean(todayOrders.failed || yesterdayOrders.failed || !customers || customers.failed > 0),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
