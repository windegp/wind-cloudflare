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
//   - statuses[]: sent/delivered/read receipts — logged only, never
//     stored as replies.
//
// v1 limits (see docs/whatsapp-webhook.md): no auto-send of any kind,
// no X-Hub-Signature-256 validation (no app secret available).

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
    contextId:
      message && message.context && message.context.id
        ? String(message.context.id)
        : null,
    rawJson: JSON.stringify(message || {}),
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
