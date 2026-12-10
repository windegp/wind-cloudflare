// ============================================
// 👁️ Admin WhatsApp read marker — POST /api/admin/whatsapp/read
// ============================================
//
// Marks one customer conversation as read for the whole admin team, so
// the unread count in the list is "customer messages that arrived after
// staff last opened this conversation".
//
//   POST { phone } -> { ok: true, phone, lastReadAt }
//
// The client sends the phone the conversation is keyed by; the server
// normalises it (Egyptian mobile, 20…) and uses that as the document id,
// so one conversation has exactly one read marker. Reading is
// orders.view: the marker is not a change to any business record, it is
// a per-conversation "seen" stamp for the list. Failing to write it is
// not fatal for the page — the count simply stays as it was.

import { NextResponse } from "next/server";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { normalizeWhatsAppPhone } from "@/lib/whatsappConfirmation";
import { normalizePhoneForMatch } from "@/lib/whatsappReplies";
import { validDocId } from "@/lib/docId";

export const dynamic = "force-dynamic";

const READS_COLLECTION = "whatsappReads";
const READ_PERMISSION = "orders.view";

export async function POST(request) {
  const auth = await verifyAdminPermission(request, READ_PERMISSION);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401 },
    );
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const raw = typeof body?.phone === "string" ? body.phone : "";
  // نفس مُطبِّع المطابقة المستخدم في بناء المحادثات، فالعلامة تتحفظ
  // على مفتاح واحد لكل محادثة مهما كانت صيغة الرقم اللي وصلت
  // (01… أو 20… أو 0020… أو 2001…). رقم محلي صالح يُقبل حتى لو صيغة
  // الإرسال الدولية رفضته.
  const local = normalizePhoneForMatch(raw);
  const phone = /^01[0-9]{9}$/.test(local)
    ? local
    : normalizeWhatsAppPhone(raw);
  if (!phone || !validDocId(phone)) {
    return NextResponse.json(
      { ok: false, error: "invalid_phone" },
      { status: 400 },
    );
  }

  const lastReadAt = new Date().toISOString();
  try {
    await firestoreAdminSet(READS_COLLECTION, phone, {
      phone,
      lastReadAt,
      readBy: auth.uid || null,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "read_marker_failed" },
      { status: 503 },
    );
  }

  return NextResponse.json({ ok: true, phone, lastReadAt });
}
