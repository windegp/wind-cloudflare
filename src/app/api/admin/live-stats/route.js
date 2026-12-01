import { serverOrderStore } from "@/lib/serverOrderStore";
import { parseDateToMs, getCairoDateStr } from "@/lib/analytics-helpers";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";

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
  const out = { orders: 0, sales: 0, provinces: [] };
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
      const status = o["Financial Status"];
      if (status === "deleted" || status === "abandoned" || status === "pending_payment") continue;
      if (o.Name && String(o.Name).startsWith("DRAFT-")) continue;
      out.orders++;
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
 * returning, and the governorates of today's orders.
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

  const num = v => (Number(v) > 0 ? Number(v) : 0);
  return Response.json(
    {
      success: true,
      date: today,
      today: {
        sessions: num(todayDoc?.count),
        newVisitors: num(todayDoc?.newVisitors),
        returningVisitors: num(todayDoc?.returningVisitors),
        orders: todayOrders.orders,
        sales: Math.round(todayOrders.sales),
        provinces: todayOrders.provinces,
      },
      yesterday: {
        sessions: num(yesterdayDoc?.count),
        orders: yesterdayOrders.orders,
        sales: Math.round(yesterdayOrders.sales),
      },
      partial: Boolean(todayOrders.failed || yesterdayOrders.failed),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
