// ============================================
// 🔔 PUBLIC NOTIFICATIONS API
// ============================================
//
//   POST /api/notifications   { phone?, email? }
//        -> { success, notifications: [...], serverTime }
//
// - الإشعارات النشطة تُقرأ عبر Service Account وتُكاش 60 ثانية في KV؛
//   أي تعديل من الأدمن يمسح الكاش فورًا.
// - فلترة الوقت والجمهور تتم على السيرفر في كل طلب.
// - الجمهور: لو الزائر معه رقم/إيميل محفوظ من أوردر سابق نتحقق منه في
//   كولكشن Orders. أي شك = «لم يشترِ بعد». السلة لا تُحسب شراءً.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import {
  MAX_ACTIVE_NOTIFICATIONS,
  selectNotifications,
  toPublicNotification,
} from "@/lib/notifications";
import { loadAllNotifications, visitorHasOrder } from "@/lib/notificationsServer";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

export async function POST(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: HEADERS });
  }
  const limited = await enforceRateLimit(request, "NOTIFICATIONS");
  if (limited) return limited;

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const phone = typeof body?.phone === "string" ? body.phone.slice(0, 30) : "";
  const email = typeof body?.email === "string" ? body.email.slice(0, 120) : "";

  try {
    const all = await loadAllNotifications();
    const hasOrder = phone || email ? await visitorHasOrder({ phone, email }) : false;
    const notifications = selectNotifications(all, { hasOrder, now: Date.now() })
      .slice(0, MAX_ACTIVE_NOTIFICATIONS)
      .map(toPublicNotification);

    return NextResponse.json(
      { success: true, notifications, serverTime: new Date().toISOString() },
      { headers: HEADERS },
    );
  } catch (error) {
    console.error("[notifications] load failed:", error?.message || error);
    return NextResponse.json(
      { success: false, notifications: [], error: "notifications_unavailable" },
      { status: 500, headers: HEADERS },
    );
  }
}
