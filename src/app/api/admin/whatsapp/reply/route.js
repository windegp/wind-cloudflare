// ============================================
// 💬 Admin WhatsApp reply — POST /api/admin/whatsapp/reply
// ============================================
//
// Sends a free-form WhatsApp reply from the /admin/whatsapp page via
// the WhatsApp Cloud API. The client sends only the conversation id
// — never a phone number: the server resolves the recipient from
// Firestore (whatsappReplies first, then whatsappStatuses), so a
// staff member cannot message an arbitrary number.
//
//   POST { conversationId, text } ->
//     { ok: true, message: { id (wamid), to, text, sentAt, sentBy,
//       conversationId }, stored: true }
//
// Auth: orders.edit (owner/admin/orders staff; viewer cannot reply).
// Token: WHATSAPP_ACCESS_TOKEN (Cloudflare secret, added by the
// owner — see docs/whatsapp-webhook.md); missing token -> 503
// whatsapp_not_configured. Meta is called FIRST, then the sent reply
// is stored in whatsappSent (doc id = wamid) so the thread can show
// it; a store failure after a successful send still answers 200
// with stored: false — never present a sent message as failed.
//
// Free-form text only works inside an open 24-hour customer-service
// window: outside it Meta answers error 131047, mapped here to
// outside_24h_window (the page shows a clear Arabic error). No
// template fallback in v1.

import { NextResponse } from "next/server";
import {
  firestoreAdminGet,
  firestoreAdminSet,
  parseFirestoreDoc,
} from "@/lib/firestoreAdmin";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { normalizeWhatsAppPhone } from "@/lib/whatsappConfirmation";

export const dynamic = "force-dynamic";

const REPLIES_COLLECTION = "whatsappReplies";
const STATUSES_COLLECTION = "whatsappStatuses";
const SENT_COLLECTION = "whatsappSent";
const PHONE_NUMBER_ID = "1506822452515307";
const GRAPH_API_VERSION = "v22.0";
const MAX_TEXT_LENGTH = 4096;

const REPLY_PERMISSION = "orders.edit";

function fail(error, status, extra = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

function logEvent(code, extra = {}) {
  // console.error survives the production removeConsole. The message
  // body is never logged — only ids (the phone is recoverable from
  // the conversation id in Firestore).
  console.error(JSON.stringify({ event: "whatsapp_reply", code, ...extra }));
}

function metaErrorCode(body) {
  const code = body?.error?.code;
  return typeof code === "number" ? code : null;
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, REPLY_PERMISSION);
  if (!auth.ok) {
    return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_text", 400);
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_TEXT_LENGTH) {
    return fail("invalid_text", 400);
  }

  const conversationId =
    typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  if (!conversationId) {
    return fail("conversation_not_found", 404);
  }

  // Resolve the recipient from Firestore — the client never supplies
  // a phone number. Reply docs carry `from`; status docs (waiting
  // cards) carry `to`.
  let found = false;
  let phone = null;
  try {
    const replyRaw = await firestoreAdminGet(
      REPLIES_COLLECTION,
      conversationId,
    );
    const reply = replyRaw ? parseFirestoreDoc(replyRaw) : null;
    if (reply) {
      found = true;
      phone = normalizeWhatsAppPhone(reply.from);
    } else {
      const statusRaw = await firestoreAdminGet(
        STATUSES_COLLECTION,
        conversationId,
      );
      const status = statusRaw ? parseFirestoreDoc(statusRaw) : null;
      if (status) {
        found = true;
        phone = normalizeWhatsAppPhone(status.to);
      }
    }
  } catch (error) {
    logEvent("CONVERSATION_LOOKUP_FAILED", {
      uid: auth.uid || null,
      conversationId,
      error: error && error.message ? error.message : String(error),
    });
    return fail("conversation_unavailable", 503);
  }
  if (!found) {
    return fail("conversation_not_found", 404);
  }
  if (!phone) {
    return fail("invalid_phone", 400);
  }

  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) {
    return fail("whatsapp_not_configured", 503);
  }

  let metaRes;
  try {
    metaRes = await fetch(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: phone,
          type: "text",
          text: { preview_url: false, body: text },
        }),
      },
    );
  } catch (error) {
    logEvent("META_UNREACHABLE", {
      uid: auth.uid || null,
      conversationId,
      error: error && error.message ? error.message : String(error),
    });
    return fail("meta_unreachable", 503);
  }

  let metaBody = {};
  try {
    metaBody = await metaRes.json();
  } catch {
    metaBody = {};
  }
  if (!metaRes.ok) {
    const code = metaErrorCode(metaBody);
    if (code === 131047) {
      // Outside the 24-hour customer-service window: free-form text
      // is rejected by Meta. No template fallback in v1.
      return fail("outside_24h_window", 400);
    }
    logEvent("META_ERROR", {
      uid: auth.uid || null,
      conversationId,
      metaCode: code,
      status: metaRes.status,
    });
    return fail("meta_error", 502, code != null ? { metaCode: code } : {});
  }

  const wamid = metaBody?.messages?.[0]?.id;
  if (typeof wamid !== "string" || !wamid) {
    logEvent("META_BAD_RESPONSE", {
      uid: auth.uid || null,
      conversationId,
    });
    return fail("meta_error", 502);
  }

  const sentAt = new Date().toISOString();
  const message = {
    id: wamid,
    to: phone,
    text,
    sentAt,
    sentBy: auth.uid || null,
    conversationId,
  };

  // Store AFTER a successful Meta send, so the thread can show the
  // reply. A store failure must not present a sent message as
  // failed: answer 200 with stored: false and let the UI warn.
  let stored = true;
  try {
    await firestoreAdminSet(SENT_COLLECTION, wamid, message);
  } catch (error) {
    stored = false;
    logEvent("SENT_STORE_FAILED", {
      uid: auth.uid || null,
      conversationId,
      wamid,
      error: error && error.message ? error.message : String(error),
    });
  }

  logEvent("REPLY_SENT", {
    uid: auth.uid || null,
    conversationId,
    wamid,
    stored,
  });

  return NextResponse.json({ ok: true, message, stored });
}
