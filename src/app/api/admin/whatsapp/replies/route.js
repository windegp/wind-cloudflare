// ============================================
// 💬 Admin list of WhatsApp replies — GET /api/admin/whatsapp/replies
// ============================================
//
// Read path for the webhook receiver: staff who may view orders
// (orders.view) can list the most recent customer replies stored by
// POST /api/whatsapp/webhook, newest first, capped at 50. No client
// code reads the `whatsappReplies` collection directly.

import { NextResponse } from "next/server";
import { firestoreAdminList, parseFirestoreDoc } from "@/lib/firestoreAdmin";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

const COLLECTION = "whatsappReplies";
const LIMIT = 50;

export async function GET(request) {
  const auth = await verifyAdminPermission(request, "orders.view");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401 },
    );
  }

  let docs;
  try {
    docs = await firestoreAdminList(COLLECTION);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "whatsapp_webhook",
        code: "REPLIES_LIST_FAILED",
        error: error && error.message ? error.message : String(error),
      }),
    );
    return NextResponse.json(
      { ok: false, error: "replies_unavailable" },
      { status: 503 },
    );
  }

  const replies = docs
    .map((doc) => parseFirestoreDoc(doc))
    .filter(Boolean)
    .sort((a, b) =>
      String(b.receivedAt || "").localeCompare(String(a.receivedAt || "")),
    )
    .slice(0, LIMIT);

  return NextResponse.json({ ok: true, replies });
}
