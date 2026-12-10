// ============================================
// 💬 WhatsApp webhook helpers — pure functions
// ============================================
//
// Event parsing/normalisation for the Meta WhatsApp Cloud API webhook
// (POST /api/whatsapp/webhook). No I/O here — the route owns the
// Firestore writes, so everything below is unit-testable in isolation.
//
// What Meta sends (entry[].changes[].value):
//   - messages[]: inbound customer messages. Our Confirm/Cancel template
//     buttons arrive as type "button" (button.text / button.payload) or
//     type "interactive" with interactive.button_reply { id, title }.
//     A free-form customer message arrives as type "text".
//     A button reply carries context.id = the wamid of the template
//     message it answers, which is how a reply is tied back to its order
//     confirmation once the sender records wamid -> order.
//   - statuses[]: sent/delivered/read receipts — stored in the
//     `whatsappStatuses` collection (latest status per message wins),
//     never stored as replies.
//
// Security: every POST must carry a valid X-Hub-Signature-256 header
// (HMAC-SHA256 of the raw body, keyed by WHATSAPP_APP_SECRET). The
// route rejects unsigned requests with 401 before anything is stored.
// The verify-token handshake (GET) is separate and unaffected.
//
// Auto behaviours live in the route (POST /api/whatsapp/webhook),
// not here: after a stored Confirm/Cancel reply it sends the
// approved auto-reply text and, on Cancel, auto-cancels the linked
// order when the edit gates allow it. Digit replies (1/2/3) map per
// Islam's definition — see DIGIT_INTENT_MAP below.

import { verifyHmacSha256 } from "./cryptoFallback";

// Verify Meta's X-Hub-Signature-256 header for a webhook POST.
// header: "sha256=<hex hmac of the raw request body, keyed by the app
// secret>". Returns false on a missing/malformed header, a missing
// secret, or a mismatch — the route must fail closed on false.
export async function verifyWhatsappSignature(rawBody, signatureHeader, appSecret) {
  if (!rawBody || !signatureHeader || !appSecret) return false;
  const prefix = "sha256=";
  if (!signatureHeader.startsWith(prefix)) return false;
  const signature = signatureHeader.slice(prefix.length);
  if (!signature) return false;
  return verifyHmacSha256(rawBody, appSecret, signature);
}

// Map a reply to a normalised intent from the button's stable id
// (payload), NOT its display text. Template wording can change, but
// the button id is the identifier Meta echoes back, so the id is the
// only key the mapping trusts. Only the ids of the two approved
// templates' buttons are mapped — a button with an unknown id has no
// guessed intent, even if its label happens to read "Confirm".
export const BUTTON_INTENT_MAP = {
  Confirm: "confirm",
  Cancel: "cancel",
  "تأكيد": "confirm",
  "إلغاء": "cancel",
};

export function normalizeWhatsappIntent(message) {
  const button = pickWhatsappButton(message);
  const id = (button.id || "").trim();
  if (id && BUTTON_INTENT_MAP[id]) return BUTTON_INTENT_MAP[id];
  if (
    message &&
    message.type === "text" &&
    message.text &&
    typeof message.text.body === "string"
  ) {
    const text = message.text.body.trim();
    // Digit replies (1/2/3): the customer answers with a number, but
    // what each number means is NOT defined yet — see DIGIT_INTENT_MAP.
    // Store the raw text only; never guess.
    if (DIGIT_INTENT_MAP[text]) return DIGIT_INTENT_MAP[text];
  }
  return null;
}

// Digit-reply meanings — defined by Islam (2026-12-08): 1 = confirm
// (تأكيد), 2 = cancel (إلغاء), 3 = reschedule (تغيير الموعد). The
// automatic template message does NOT include digit instructions —
// digits belong to the manual confirmation message — so digit replies
// are a fallback path, but they are mapped whenever they arrive via
// the webhook.
export const DIGIT_INTENT_MAP = {
  1: "confirm",
  2: "cancel",
  3: "reschedule",
};

// Button tap from a message, if any.
export function pickWhatsappButton(message) {
  if (!message || typeof message !== "object") return { text: null, id: null };
  // Template quick-reply buttons (our Confirm/Cancel).
  if (message.type === "button" && message.button) {
    return {
      text: message.button.text || null,
      id: message.button.payload || null,
    };
  }
  // Interactive replies (button_reply / list_reply).
  if (message.type === "interactive" && message.interactive) {
    const br = message.interactive.button_reply;
    if (br) return { text: br.title || null, id: br.id || null };
    const lr = message.interactive.list_reply;
    if (lr) return { text: lr.title || null, id: lr.id || null };
  }
  return { text: null, id: null };
}

// Normalise one inbound message into a flat Firestore-safe record.
// All fields are string/number/boolean/null: firestoreAdminSet only
// stores flat fields, so the raw message is kept as a JSON string.
// `intent` is "confirm"/"cancel"/"reschedule" — template buttons map
// from their id via BUTTON_INTENT_MAP, digit replies map via
// DIGIT_INTENT_MAP — and null for free-form text (see
// normalizeWhatsappIntent).
export function toWhatsappReplyRecord(message) {
  const button = pickWhatsappButton(message);
  const ts = message && message.timestamp ? Number(message.timestamp) : null;
  return {
    id: message && message.id ? String(message.id) : null,
    from: message && message.from ? String(message.from) : null,
    timestamp: message && message.timestamp ? String(message.timestamp) : null,
    receivedAt: ts ? new Date(ts * 1000).toISOString() : new Date().toISOString(),
    type: message && message.type ? String(message.type) : null,
    text:
      message && message.text && typeof message.text.body === "string"
        ? message.text.body
        : null,
    buttonText: button.text,
    buttonId: button.id,
    intent: normalizeWhatsappIntent(message),
    contextId:
      message && message.context && message.context.id
        ? String(message.context.id)
        : null,
    rawJson: JSON.stringify(message || {}),
  };
}

// Normalise one delivery status into a flat Firestore-safe record.
// Doc id is the status id (the wamid of the message it refers to), so
// sent → delivered → read merge into one document holding the latest
// state for that message.
export function toWhatsappStatusRecord(status) {
  const ts = status && status.timestamp ? Number(status.timestamp) : null;
  return {
    id: status && status.id ? String(status.id) : null,
    status: status && status.status ? String(status.status) : null,
    to: status && status.recipient_id ? String(status.recipient_id) : null,
    timestamp: status && status.timestamp ? String(status.timestamp) : null,
    receivedAt: ts ? new Date(ts * 1000).toISOString() : new Date().toISOString(),
    rawJson: JSON.stringify(status || {}),
  };
}

// Split a webhook body into inbound messages and delivery statuses.
// Unknown shapes yield empty arrays — the route still answers 200.
export function extractWhatsappEvents(body) {
  const messages = [];
  const statuses = [];
  if (!body || typeof body !== "object") return { messages, statuses };
  if (body.object && body.object !== "whatsapp_business_account") {
    return { messages, statuses };
  }
  const entries = Array.isArray(body.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry && entry.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = (change && change.value) || {};
      if (Array.isArray(value.messages)) messages.push(...value.messages);
      if (Array.isArray(value.statuses)) statuses.push(...value.statuses);
    }
  }
  return { messages, statuses };
}
