// ============================================
// 🧪 ADMIN TEST MODE — فتح/قفل نافذة الطلبات التجريبية
// ============================================
//
// GET  → حالة النافذة (مفتوحة؟ فاضل قد إيه؟ الهويات متسجلة؟)
// POST → { action: "arm" | "close", phone?, email? }
//
// الأدمن بس: نفس صلاحية تعديل الطلبات (orders.edit). مفيش أي مسار عام
// بيكتب في مستند الحالة.

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { firestoreAdminGet, firestoreAdminSet, parseFirestoreDoc } from "@/lib/firestoreAdmin";
import {
  TEST_MODE_COLLECTION,
  TEST_MODE_DOC_ID,
  buildTestModeState,
  normalizeTestEmail,
  normalizeTestPhone,
  testModeIsActive,
  testModeRemainingMs,
} from "@/lib/testMode";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private" };

function fail(error, status, message) {
  return NextResponse.json({ success: false, error, message }, { status, headers: NO_STORE });
}

async function readState() {
  try {
    const raw = await firestoreAdminGet(TEST_MODE_COLLECTION, TEST_MODE_DOC_ID);
    return raw ? parseFirestoreDoc(raw) : null;
  } catch (error) {
    console.error("[admin/test-mode] read failed:", error?.message || error);
    return null;
  }
}

function statusOf(state) {
  return {
    active: testModeIsActive(state),
    enabledUntil: Number(state?.enabledUntil) || 0,
    remainingMs: testModeRemainingMs(state),
    armedBy: String(state?.armedBy || ""),
    hasPhoneIdentity: Boolean(state?.phoneHash),
    hasEmailIdentity: Boolean(state?.emailHash),
  };
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
  return NextResponse.json({ success: true, ...statusOf(await readState()) }, { headers: NO_STORE });
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);

  const body = await request.json().catch(() => ({}));
  const action = String(body?.action || "").trim();

  if (action === "close") {
    // القفل بيشيل البصمات كمان: النافذة بتقفل والهوية مش بتفضل متخزنة.
    try {
      await firestoreAdminSet(TEST_MODE_COLLECTION, TEST_MODE_DOC_ID, {
        enabledUntil: 0,
        phoneHash: "",
        emailHash: "",
        armedBy: String(auth.uid || ""),
        updatedAt: Date.now(),
      });
    } catch (error) {
      console.error("[admin/test-mode] close failed:", error?.message || error);
      return fail("test_mode_write_failed", 503, "تعذر قفل وضع التجربة. حاول تاني.");
    }
    return NextResponse.json({ success: true, ...statusOf(await readState()) }, { headers: NO_STORE });
  }

  if (action !== "arm") return fail("invalid_action", 400, "إجراء غير معروف.");

  const phone = normalizeTestPhone(body?.phone);
  const email = normalizeTestEmail(body?.email);
  if (!phone && !email) return fail("missing_identity", 400, "لازم رقم تليفون أو إيميل للتجربة.");

  try {
    const state = await buildTestModeState({ phone, email, armedBy: auth.uid });
    await firestoreAdminSet(TEST_MODE_COLLECTION, TEST_MODE_DOC_ID, state);
  } catch (error) {
    console.error("[admin/test-mode] arm failed:", error?.message || error);
    return fail("test_mode_write_failed", 503, "تعذر تشغيل وضع التجربة. حاول تاني.");
  }
  return NextResponse.json({ success: true, ...statusOf(await readState()) }, { headers: NO_STORE });
}
