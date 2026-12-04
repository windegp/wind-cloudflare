// ============================================
// 🧪 POST /api/test-mode/check — هل الطلب ده تجربة؟
// ============================================
//
// بيتنادى من صفحة الشيك آوت قبل كتابة الطلب، وبيرجع { test: true|false }
// بس. مفيش أي بيانات عن الهوية أو وقت الانتهاء في الرد.
//
// الفشل = false: أي مشكلة في القراءة أو الإعداد، الطلب بيكمل طلب عادي
// بتتبعه العادي. النافذة بتوسّع التتبع، ما بتقفلوش.

import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { firestoreAdminGet, parseFirestoreDoc } from "@/lib/firestoreAdmin";
import { TEST_MODE_COLLECTION, TEST_MODE_DOC_ID, evaluateTestOrder } from "@/lib/testMode";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function POST(request) {
  const limited = await enforceRateLimit(request, "READ");
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  let test = false;
  try {
    const raw = await firestoreAdminGet(TEST_MODE_COLLECTION, TEST_MODE_DOC_ID);
    const state = raw ? parseFirestoreDoc(raw) : null;
    test = await evaluateTestOrder(state, { phone: body?.phone, email: body?.email });
  } catch (error) {
    console.error("[test-mode] check failed:", error?.message || error);
    test = false;
  }
  return NextResponse.json({ test }, { headers: NO_STORE });
}
