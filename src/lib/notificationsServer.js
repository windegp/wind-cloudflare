// ============================================
// 🔔 NOTIFICATIONS (SERVER) — قراءة وكاش وتحقق الجمهور
// ============================================
// منفصل عن route.js عشان Next.js مايعتبرش الدوال دي exports للمسار.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { kvGet, kvSet } from "@/lib/kv-cache";
import { normalizeNotification } from "@/lib/notifications";

export const NOTIFICATIONS_CACHE_KEY = "notifications_active_v1";
export const NOTIFICATIONS_CACHE_TTL_SECONDS = 60;

/** يقرأ كل الإشعارات (كاش 60 ثانية) ويعيدها بشكل موحّد. */
export async function loadAllNotifications() {
  try {
    const cached = await kvGet(NOTIFICATIONS_CACHE_KEY);
    if (cached && Array.isArray(cached.items)) return cached.items;
  } catch {
    // الكاش غير متاح: نكمل بقراءة Firestore مباشرة
  }

  const rows = await serverOrderStore.query("notifications", { limit: 300 });
  const items = rows.map((row) => normalizeNotification({ ...(row.data || {}), id: row.id }));

  try {
    await kvSet(
      NOTIFICATIONS_CACHE_KEY,
      { items, at: new Date().toISOString() },
      NOTIFICATIONS_CACHE_TTL_SECONDS,
    );
  } catch {
    // فشل الكاش لا يفشل الطلب
  }
  return items;
}

/**
 * هل الزائر عنده أوردر حقيقي؟ يتحقق من Phone ثم Email في كولكشن Orders.
 * الطلبات التجريبية (isTest) لا تُحسب. أي فشل أو شك = false.
 */
export async function visitorHasOrder({ phone, email }) {
  const cleanPhone = String(phone || "").trim();
  const digits = cleanPhone.replace(/\D/g, "");
  const cleanEmail = String(email || "").trim().toLowerCase();

  const attempts = [];
  if (digits.length >= 10) {
    attempts.push({ field: "Phone", value: cleanPhone });
    if (digits !== cleanPhone) attempts.push({ field: "Phone", value: digits });
  }
  if (cleanEmail) attempts.push({ field: "Email", value: cleanEmail });

  for (const attempt of attempts) {
    try {
      const rows = await serverOrderStore.query("Orders", {
        filters: [{ field: attempt.field, op: "EQUAL", value: attempt.value }],
        limit: 5,
      });
      if (rows.some((row) => row?.data?.isTest !== true)) return true;
    } catch {
      // فشل استعلام واحد لا يمنع تجربة الباقي
    }
  }
  return false;
}
