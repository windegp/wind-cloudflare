// ============================================
// 🔔 ADMIN NOTIFICATIONS API
// ============================================
//
//   GET    /api/admin/notifications        -> قائمة كل الإشعارات
//   POST   /api/admin/notifications        -> إنشاء/تعديل ({ id?, notification })
//   PATCH  /api/admin/notifications        -> تفعيل/تثبيت ({ id, active?, pinned? })
//   DELETE /api/admin/notifications?id=..  -> حذف
//
// الكتابة هنا عبر Service Account (serverOrderStore) فتتخطى قواعد
// Firestore، والصلاحية تُفرض بـ verifyAdminPermission("notifications.manage")
// — يعني مجموعة `notifications` تفضل مقفولة على العملاء في القواعد،
// والقراءة العامة تمر من /api/notifications فقط.

import { NextResponse } from "next/server";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { kvDelete } from "@/lib/kv-cache";
import { firestoreAdminDelete } from "@/lib/firestoreAdmin";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import {
  MAX_ORDER_VALUE,
  normalizeNotification,
  validateNotification,
} from "@/lib/notifications";
import { NOTIFICATIONS_CACHE_KEY } from "@/lib/notificationsServer";

export const dynamic = "force-dynamic";

const COLLECTION = "notifications";

function authError(auth) {
  const status = auth.status === 403 ? 403 : 401;
  return NextResponse.json({ success: false, error: auth.reason || "unauthorized" }, { status });
}

function badRequest(error) {
  return NextResponse.json({ success: false, error }, { status: 400 });
}

/** يبني المستند من الحقول المتحقَّق منها فقط — أي حقل إضافي يُتجاهل. */
function buildDoc(notification, nowIso) {
  const n = normalizeNotification(notification);
  return {
    type: n.type,
    title: n.title,
    body: n.body,
    imageUrl: n.imageUrl,
    ctaLabel: n.ctaLabel,
    ctaUrl: n.ctaUrl,
    discountCode: n.discountCode,
    audience: n.audience,
    startsAt: new Date(n.startsAt).toISOString(),
    endsAt: new Date(n.endsAt).toISOString(),
    pinned: n.pinned,
    active: n.active,
    order: Math.min(Math.max(n.order, 0), MAX_ORDER_VALUE),
    game: n.type === "game" && n.game
      ? {
          prizeType: n.game.prizeType,
          value: n.game.value,
          productId: n.game.productId,
          durationDays: n.game.durationDays,
        }
      : null,
    updatedAt: nowIso,
  };
}

async function clearCache() {
  try {
    await kvDelete(NOTIFICATIONS_CACHE_KEY);
  } catch {
    // الكاش غير متاح: أسوأ حالة تأخير 60 ثانية
  }
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "notifications.manage");
  if (!auth.ok) return authError(auth);

  try {
    const rows = await serverOrderStore.query(COLLECTION, { limit: 300 });
    const notifications = rows
      .map((row) => normalizeNotification({ ...(row.data || {}), id: row.id }))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.order - a.order);

    return NextResponse.json(
      { success: true, notifications, serverTime: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    console.error("[admin/notifications] list failed:", error?.message || error);
    return NextResponse.json(
      { success: false, error: "notifications_load_failed", notifications: [] },
      { status: 500 },
    );
  }
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, "notifications.manage");
  if (!auth.ok) return authError(auth);

  let body;
  try {
    body = await request.json();
  } catch {
    return badRequest("invalid_json");
  }

  const notification = body?.notification;
  const editingId = typeof body?.id === "string" && body.id.trim() ? body.id.trim() : null;

  const validationError = validateNotification(notification);
  if (validationError) return badRequest(validationError);

  const now = new Date().toISOString();
  const data = buildDoc(notification, now);

  try {
    if (editingId) {
      const record = await serverOrderStore.get(COLLECTION, editingId);
      if (!record) {
        return NextResponse.json({ success: false, error: "notification_not_found" }, { status: 404 });
      }
      await serverOrderStore.commit([{
        collection: COLLECTION,
        id: editingId,
        data,
        version: record.version,
        merge: true,
      }]);
      await clearCache();
      return NextResponse.json({ success: true, id: editingId });
    }

    const randomId = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const id = `notif_${randomId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    await serverOrderStore.commit([{
      collection: COLLECTION,
      id,
      data: { ...data, createdAt: now, createdBy: auth.uid || "" },
      create: true,
    }]);
    await clearCache();
    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error("[admin/notifications] save failed:", error?.message || error);
    return NextResponse.json({ success: false, error: "notification_save_failed" }, { status: 500 });
  }
}

export async function PATCH(request) {
  const auth = await verifyAdminPermission(request, "notifications.manage");
  if (!auth.ok) return authError(auth);

  let body;
  try {
    body = await request.json();
  } catch {
    return badRequest("invalid_json");
  }

  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id) return badRequest("invalid_id");

  const patch = {};
  if (typeof body?.active === "boolean") patch.active = body.active;
  if (typeof body?.pinned === "boolean") patch.pinned = body.pinned;
  if (!Object.keys(patch).length) return badRequest("nothing_to_update");

  try {
    const record = await serverOrderStore.get(COLLECTION, id);
    if (!record) {
      return NextResponse.json({ success: false, error: "notification_not_found" }, { status: 404 });
    }
    await serverOrderStore.commit([{
      collection: COLLECTION,
      id,
      data: { ...patch, updatedAt: new Date().toISOString() },
      version: record.version,
      merge: true,
    }]);
    await clearCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[admin/notifications] patch failed:", error?.message || error);
    return NextResponse.json({ success: false, error: "notification_update_failed" }, { status: 500 });
  }
}

export async function DELETE(request) {
  const auth = await verifyAdminPermission(request, "notifications.manage");
  if (!auth.ok) return authError(auth);

  const id = new URL(request.url).searchParams.get("id")?.trim() || "";
  if (!id) return badRequest("invalid_id");

  try {
    const record = await serverOrderStore.get(COLLECTION, id);
    if (!record) {
      return NextResponse.json({ success: false, error: "notification_not_found" }, { status: 404 });
    }
    await firestoreAdminDelete(COLLECTION, id);
    await clearCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[admin/notifications] delete failed:", error?.message || error);
    return NextResponse.json({ success: false, error: "notification_delete_failed" }, { status: 500 });
  }
}
