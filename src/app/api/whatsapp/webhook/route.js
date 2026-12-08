// ============================================
// 💬 WhatsApp webhook receiver — GET + POST /api/whatsapp/webhook
// ============================================
//
// Meta WhatsApp Cloud API calls this route:
//   GET  — webhook verification handshake. Meta sends hub.mode=subscribe,
//          hub.verify_token and hub.challenge; we answer the challenge
//          as plain text only when the token matches the
//          WHATSAPP_VERIFY_TOKEN Cloudflare secret (fail closed when the
//          secret is missing).
//   POST — inbound events: customer button taps (Confirm/Cancel on the
//          order-confirmation template) and free-form messages. Each one
//          is stored as a document in the `whatsappReplies` collection
//          (doc id = the message wamid) via the Service Account, which
//          bypasses Firestore Security Rules. Delivery statuses are
//          logged only, never stored.
//
// Always answers 200 to POST, even when a write fails (the failure is
// logged) — a 5xx would make Meta retry the same event.
//
// v1 sends NO WhatsApp message of any kind: no auto follow-up, no
// forward, no notification. Only receive + store + log.
// No X-Hub-Signature-256 validation in v1 (no app secret available);
// see docs/whatsapp-webhook.md for the follow-ups.
//
// Setup (owner step, after merge): add the WHATSAPP_VERIFY_TOKEN secret
// on the windeg Worker (Cloudflare dashboard → Workers & Pages → windeg
// → Settings → Variables, or `wrangler secret put WHATSAPP_VERIFY_TOKEN`).
// The value is already in Islam's hands. Without it, GET verification
// answers 403 and Meta cannot subscribe.

import { NextResponse } from "next/server";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import {
  extractWhatsappEvents,
  toWhatsappReplyRecord,
} from "@/lib/whatsappWebhook";

export const dynamic = "force-dynamic";

const COLLECTION = "whatsappReplies";

function logEvent(code, extra = {}) {
  console.log(JSON.stringify({ event: "whatsapp_webhook", code, ...extra }));
}

export async function GET(request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (mode === "subscribe" && challenge && verifyToken && token === verifyToken) {
    return new Response(challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request) {
  let body = null;
  try {
    body = await request.json();
  } catch {
    logEvent("INVALID_JSON");
  }

  if (body) {
    const { messages, statuses } = extractWhatsappEvents(body);

    for (const message of messages) {
      try {
        const record = toWhatsappReplyRecord(message);
        // Fall back to a synthetic id when Meta sends no message id.
        const docId =
          record.id ||
          `no-id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await firestoreAdminSet(COLLECTION, docId, record);
        logEvent("REPLY_STORED", {
          id: record.id,
          from: record.from,
          type: record.type,
          button: record.buttonText,
          context: record.contextId,
        });
      } catch (error) {
        // Still 200 below: Meta must not retry-loop on a storage failure.
        console.error(
          JSON.stringify({
            event: "whatsapp_webhook",
            code: "STORE_FAILED",
            id: (message && message.id) || null,
            error: error && error.message ? error.message : String(error),
          }),
        );
      }
    }

    for (const status of statuses) {
      logEvent("STATUS", {
        id: status.id || null,
        status: status.status || null,
        to: status.recipient_id || null,
        timestamp: status.timestamp || null,
      });
    }
  }

  return NextResponse.json({ ok: true });
}
