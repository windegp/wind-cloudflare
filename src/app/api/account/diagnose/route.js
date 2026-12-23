import { NextResponse } from "next/server";
import { readSession } from "@/lib/otpStore";
import { readSessionFromRequest, sessionIsValid } from "@/lib/customerSession";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import {
  cairoOffsetMs, describeError, parseOrderTime, phoneVariants, readAccountCreatedAtDetailed, resolveAccountDateMs,
} from "@/lib/accountOrders";
import { serverOrderStore } from "@/lib/serverOrderStore";

/**
 * تشخيص للقراءة فقط لحالة تاريخ الحساب وتعتيم الطلبات.
 *
 * الغرض: إن لم يظهر التصحيح أثره، نعرف لماذا — بلا تخمين وبلا كتابة. يرجّع
 * التاريخ المخزَّن وقيمته بالميللي ثانية، وصيغ الهاتف التي جُرِّبت، وأقدم/أحدث
 * طلب لكل صيغة، وقرار التعتيم لكل طلب مع سببه، وأي خطأ وقع في الطريق.
 *
 * الهاتف من الجلسة وحدها: لا معامل في الرابط، ولا بيانات عميل آخر.
 */
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store" };
const PROBE_LIMIT = 5;
const ASSUMED_ORDER_TIME_ZONE = "Africa/Cairo";

const json = (body, status = 200) => NextResponse.json(body, { status, headers: HEADERS });

function orderNumberOf(data) {
  const value = Number(data?.["Order Number"]);
  return Number.isSafeInteger(value) ? value : null;
}

/** نفس قاعدة `mapOrderRow`: التعتيم يحتاج إثباتين — تاريخ الحساب وتاريخ الطلب. */
function decideMasked(orderMs, accountMs) {
  if (accountMs === null) return { masked: true, reason: "no_account_date" };
  if (orderMs === null) return { masked: true, reason: "no_order_date" };
  if (orderMs < accountMs) return { masked: true, reason: "order_before_account" };
  return { masked: false, reason: "order_at_or_after_account" };
}

export async function GET(request) {
  const parsed = await readSessionFromRequest(request, process.env.ACCOUNT_SESSION_SECRET).catch(() => null);
  const record = parsed?.sessionId ? await readSession(parsed.sessionId).catch(() => null) : null;
  if (!record || !sessionIsValid(record, Date.now())) return json({ error: "unauthorized" }, 401);

  const phone = String(record.data?.phone || "");
  const normalizedPhone = normalizeAccountPhone(phone);
  const variants = normalizedPhone ? phoneVariants(normalizedPhone, phone) : [];
  const errors = [];

  const stored = await readAccountCreatedAtDetailed(phone, { store: serverOrderStore });
  const resolved = await resolveAccountDateMs(phone, { accountCreatedAt: stored.value, store: serverOrderStore });
  // القرار هنا يعكس ما تفعله الصفحة فعلًا: المخزَّن، وإلا أقدم طلب.
  const accountMs = resolved.ms;
  if (stored.error) errors.push({ stage: "account_date", code: stored.error, detail: stored.detail });

  const probe = async (variant, direction) => {
    try {
      return await serverOrderStore.query("Orders", {
        filters: [{ field: "Phone", op: "EQUAL", value: variant }],
        orderBy: { field: "Created at", direction },
        limit: PROBE_LIMIT,
      });
    } catch (error) {
      errors.push({
        stage: "orders_query", variant, direction,
        code: error?.code || "UNEXPECTED", detail: describeError(error),
      });
      return null;
    }
  };

  const collected = [];
  const seen = new Set();
  let matchedVariant = null;
  for (const variant of variants) {
    const rows = await probe(variant, "ASCENDING");
    if (rows && rows.length && matchedVariant === null) matchedVariant = variant;
    for (const row of rows || []) {
      const raw = row?.data?.["Created at"];
      const orderMs = parseOrderTime(raw);
      const key = `${row?.id}:${raw}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push({
        variant,
        orderId: row?.id || null,
        orderNumber: orderNumberOf(row?.data),
        createdAt: typeof raw === "string" ? raw : null,
        createdAtMs: orderMs,
      });
    }
  }
  // أحدث الطلبات للصيغة التي طابقت وحدها — ليرى المتشخِّص الطرفين.
  if (matchedVariant) {
    for (const row of (await probe(matchedVariant, "DESCENDING")) || []) {
      const raw = row?.data?.["Created at"];
      const key = `${row?.id}:${raw}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push({
        variant: matchedVariant,
        orderId: row?.id || null,
        orderNumber: orderNumberOf(row?.data),
        createdAt: typeof raw === "string" ? raw : null,
        createdAtMs: parseOrderTime(raw),
      });
    }
  }

  const orders = collected
    .map((order) => ({ ...order, ...decideMasked(order.createdAtMs, accountMs) }))
    .sort((a, b) => (a.createdAtMs ?? Infinity) - (b.createdAtMs ?? Infinity));
  const oldest = orders.find((order) => order.createdAtMs !== null) || null;

  return json({
    readOnly: true,
    runtimeTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown",
    assumedOrderTimeZone: ASSUMED_ORDER_TIME_ZONE,
    cairoOffsetMinutes: Math.round(cairoOffsetMs(Date.now()) / 60000),
    phone: normalizedPhone || null,
    variants,
    matchedVariant,
    probedPerFormat: PROBE_LIMIT,
    account: {
      storedValue: stored.value,
      storedMs: parseOrderTime(stored.value),
      resolvedMs: resolved.ms,
      source: resolved.source,
    },
    oldestOrder: oldest,
    orders,
    decision: oldest
      ? { orderNumber: oldest.orderNumber, masked: oldest.masked, reason: oldest.reason }
      : null,
    errors,
  });
}
