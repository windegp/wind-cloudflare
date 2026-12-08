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
//          stored in the `whatsappStatuses` collection (doc id = the
//          message wamid; sent → delivered → read merge into the latest
//          state). Nothing is console-log-only in production:
//          next.config strips console.log in production builds, so a log
//          line is not a record.
//
// Security: POST is authenticated. Meta signs every webhook POST with
// X-Hub-Signature-256 (HMAC-SHA256 of the RAW body, keyed by the Meta
// App Secret). The route reads the raw body first, verifies the
// signature against the WHATSAPP_APP_SECRET Cloudflare secret, and
// answers 401 — storing nothing — on a missing/invalid signature or a
// missing secret. Without this, anyone who knows the URL could forge
// replies (even fake "confirmations") into Firestore. The signature is
// checked over the raw bytes, so the body is read with request.text()
// and parsed only after verification.
//
// Always answers 200 to a verified POST, even when a write fails (the
// failure is logged via console.error, which survives removeConsole) —
// a 5xx would make Meta retry the same event.
//
// v1 sends NO WhatsApp message of any kind: no auto follow-up, no
// forward, no notification. Only receive + store.
//
// Setup (owner step, after merge): add both secrets on the windeg
// Worker (Cloudflare dashboard → Workers & Pages → windeg → Settings →
// Variables, or `wrangler secret put <NAME>`):
//   WHATSAPP_VERIFY_TOKEN — the verify-token value already in Islam's
//     hands; without it GET verification answers 403.
//   WHATSAPP_APP_SECRET — the Meta App Secret (App Dashboard → Settings
//     → Basic → App Secret); Islam adds it himself, it is never sent in
//     chat and never stored in the repo. Without it POST answers 401.

import { NextResponse } from "next/server";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import {
  extractWhatsappEvents,
  toWhatsappReplyRecord,
  toWhatsappStatusRecord,
  verifyWhatsappSignature,
} from "@/lib/whatsappWebhook";

export const dynamic = "force-dynamic";

const COLLECTION = "whatsappReplies";
const STATUS_COLLECTION = "whatsappStatuses";

function logEvent(code, extra = {}) {
  console.log(JSON.stringify({ event: "whatsapp_webhook", code, ...extra }));
}

function logError(code, extra = {}) {
  // console.error survives the production removeConsole (only "error"
  // is excluded from stripping); failures must stay visible.
  console.error(JSON.stringify({ event: "whatsapp_webhook", code, ...extra }));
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
  // Read the RAW body first: the HMAC is computed over the exact bytes
  // Meta sent, and request.json() would lose them.
  let rawBody = null;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ ok: true });
  }

  // Authenticate the sender before parsing or storing anything.
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const signature = request.headers.get("x-hub-signature-256");
  if (
    !appSecret ||
    !(await verifyWhatsappSignature(rawBody, signature, appSecret))
  ) {
    return NextResponse.json(
      { ok: false, error: "invalid_signature" },
      { status: 401 },
    );
  }

  let body = null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    logError("INVALID_JSON");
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
          intent: record.intent,
          context: record.contextId,
        });
      } catch (error) {
        // Still 200 below: Meta must not retry-loop on a storage failure.
        logError("STORE_FAILED", {
          id: (message && message.id) || null,
          error: error && error.message ? error.message : String(error),
        });
      }
    }

    for (const status of statuses) {
      try {
        const record = toWhatsappStatusRecord(status);
        const docId =
          record.id ||
          `no-id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await firestoreAdminSet(STATUS_COLLECTION, docId, record);
      } catch (error) {
        logError("STATUS_STORE_FAILED", {
          id: (status && status.id) || null,
          error: error && error.message ? error.message : String(error),
        });
      }
    }
  }

  return NextResponse.json({ ok: true });
}
