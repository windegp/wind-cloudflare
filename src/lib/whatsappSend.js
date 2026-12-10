// ============================================
// 💬 WhatsApp send helper — Meta Cloud API sends
// ============================================
//
// One place for every server-side WhatsApp send:
//   - the order-confirmation template (auto-send from create-order),
//   - free-form text (auto-reply from the webhook, manual reply box).
//
// The reply route (POST /api/admin/whatsapp/reply) keeps its own
// inline Meta call (it predates this helper and carries its own
// rate-limit/idempotency flow); new senders use this module.
//
// Rules, same as the reply route:
//   - The token is read-only from process.env.WHATSAPP_ACCESS_TOKEN
//     (Cloudflare secret, added by the owner). It is never in a query
//     string, a log, or the repo. A missing token is a skipped send,
//     never an exception.
//   - Meta errors are logged code-only (metaCode + HTTP status).
//   - Nothing here throws: every function returns a result object so
//     a failed send can never fail an order or a webhook POST.
//
// Approved auto-reply texts (Islam 2026-12-10, Vesper-style):
//   Confirm EN/AR and Cancel EN/AR, {{1}} = the order number.
//   The reply language follows the button the customer tapped
//   (EN buttons -> EN, AR buttons -> AR, digit replies -> AR).

import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import { getKV } from "@/lib/kv-cache";
import { normalizeWhatsAppPhone } from "@/lib/whatsappConfirmation";

export const WHATSAPP_PHONE_NUMBER_ID = "1506822452515307";
export const WHATSAPP_GRAPH_API_VERSION = "v22.0";
export const WHATSAPP_CONFIRM_TEMPLATE = "wind_order_confirmation_ar_v2";
export const WHATSAPP_CONFIRMATIONS_COLLECTION = "whatsappConfirmations";

const META_MESSAGES_URL = `https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;

// One confirmation template per order, 24h TTL, fails open (same
// pattern as claimOrderSend in src/lib/orderSendCap.js). Direct KV
// put with expirationTtl — kvSet would store this key forever,
// because only the idempotency_/write_guard_ prefixes carry a TTL.
const AUTO_CONFIRM_CLAIM_TTL_SECONDS = 24 * 60 * 60;
const AUTO_REPLY_CLAIM_TTL_SECONDS = 24 * 60 * 60;

function metaErrorCode(body) {
  const code = body?.error?.code;
  return typeof code === "number" ? code : null;
}

async function postToMeta(payload) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) {
    return { ok: false, error: "whatsapp_not_configured" };
  }
  let metaRes;
  try {
    metaRes = await fetch(META_MESSAGES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "whatsapp_send",
        code: "META_UNREACHABLE",
        error: error && error.message ? error.message : String(error),
      }),
    );
    return { ok: false, error: "meta_unreachable" };
  }
  let metaBody = {};
  try {
    metaBody = await metaRes.json();
  } catch {
    metaBody = {};
  }
  if (!metaRes.ok) {
    const code = metaErrorCode(metaBody);
    console.error(
      JSON.stringify({
        event: "whatsapp_send",
        code: "META_ERROR",
        metaCode: code,
        status: metaRes.status,
      }),
    );
    return { ok: false, error: "meta_error", metaCode: code, status: metaRes.status };
  }
  const wamid = metaBody?.messages?.[0]?.id;
  if (typeof wamid !== "string" || !wamid) {
    console.error(
      JSON.stringify({ event: "whatsapp_send", code: "META_BAD_RESPONSE" }),
    );
    return { ok: false, error: "meta_bad_response" };
  }
  return { ok: true, wamid };
}

// Send a template message. parameters are the body parameters in
// order (bare strings; the template adds "#" before {{1}} and the
// currency after {{2}}).
export async function sendWhatsAppTemplate({ to, template, language, parameters = [] }) {
  const address = normalizeWhatsAppPhone(to);
  if (!address) return { ok: false, error: "invalid_phone" };
  if (!template || !language) return { ok: false, error: "invalid_template" };
  return postToMeta({
    messaging_product: "whatsapp",
    to: address,
    type: "template",
    template: {
      name: template,
      language: { code: language },
      components: [
        {
          type: "body",
          parameters: parameters.map((text) => ({ type: "text", text: String(text) })),
        },
      ],
    },
  });
}

// Send a free-form text message (needs an open 24h service window;
// the customer's tap opens it, so the auto-reply is allowed).
export async function sendWhatsAppText({ to, body }) {
  const address = normalizeWhatsAppPhone(to);
  if (!address) return { ok: false, error: "invalid_phone" };
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) return { ok: false, error: "invalid_text" };
  return postToMeta({
    messaging_product: "whatsapp",
    to: address,
    type: "text",
    text: { preview_url: false, body: text },
  });
}

async function claimKvKey(key) {
  try {
    const kv = await getKV();
    if (!kv) return true;
    const current = await kv.get(key);
    if (current !== null && current !== undefined) return false;
    await kv.put(key, JSON.stringify({ at: Date.now() }), {
      expirationTtl: AUTO_CONFIRM_CLAIM_TTL_SECONDS,
    });
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "whatsapp_send",
        code: "CLAIM_FAILED_OPEN",
        error: error && error.message ? error.message : String(error),
      }),
    );
    return true;
  }
}

async function releaseKvKey(key) {
  try {
    const kv = await getKV();
    if (!kv) return;
    await kv.delete(key);
  } catch {
    // A stale claim only blocks a retry for 24h; never fail the order.
  }
}

// Exactly one auto-confirmation per order. Fails open like
// claimOrderSend: a KV outage must not block checkout.
export async function claimWhatsappAutoConfirm(orderId) {
  if (typeof orderId !== "string" || !orderId) return false;
  return claimKvKey(`whatsapp_auto_confirm_${orderId}`);
}

export async function releaseWhatsappAutoConfirm(orderId) {
  if (typeof orderId !== "string" || !orderId) return;
  await releaseKvKey(`whatsapp_auto_confirm_${orderId}`);
}

// Exactly one auto-reply per (order, intent): a customer tapping
// Confirm twice must not get the text twice.
export async function claimWhatsappAutoReply(orderId, intent) {
  if (typeof orderId !== "string" || !orderId) return false;
  if (intent !== "confirm" && intent !== "cancel") return false;
  try {
    const kv = await getKV();
    if (!kv) return true;
    const key = `whatsapp_auto_reply_${orderId}_${intent}`;
    const current = await kv.get(key);
    if (current !== null && current !== undefined) return false;
    await kv.put(key, JSON.stringify({ at: Date.now() }), {
      expirationTtl: AUTO_REPLY_CLAIM_TTL_SECONDS,
    });
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "whatsapp_send",
        code: "CLAIM_FAILED_OPEN",
        error: error && error.message ? error.message : String(error),
      }),
    );
    return true;
  }
}

// The template supplies the currency, so the total is sent bare:
// 1855 -> "1855", 1855.5 -> "1855.5". Null when not a number.
export function formatBareTotal(total) {
  const n = Number(total);
  return Number.isFinite(n) ? String(n) : null;
}

// ---- Approved auto-reply texts (verbatim) ----

export const AUTO_REPLY_TEXTS = {
  confirm: {
    en: "Order Confirmed! Your order #{{1}} from WIND Shopping is confirmed ✅ Thank you for your trust",
    ar: "تم تأكيد الطلب! تم تأكيد طلبك رقم #{{1}} من WIND Shopping ✅ شكراً لثقتك",
  },
  cancel: {
    en: "Order Cancelled. Your order #{{1}} from WIND Shopping has been cancelled. Thank you for letting us know.",
    ar: "تم إلغاء الطلب. تم إلغاء طلبك رقم #{{1}} من WIND Shopping. شكراً لإبلاغنا.",
  },
};

// Sent instead of the "has been cancelled" text when the order cannot
// be auto-cancelled (already preparing/shipped/submitted, or no linked
// order): the order is unchanged, staff follow up from the page.
export const STAFF_FOLLOWUP_TEXT = {
  ar: "استلمنا طلب الإلغاء، وفريقنا هيتواصل معاك للتأكيد.",
  en: "We received your cancellation request — our team will contact you to confirm.",
};

// Build the auto-reply for an intent in a language. Returns null for
// an unknown intent, an unknown language, or a missing order number —
// the caller must not send without an order number (never guess one).
export function buildAutoReplyText({ intent, language, orderNumber }) {
  const order =
    typeof orderNumber === "string" && orderNumber.trim()
      ? orderNumber.trim()
      : null;
  const template =
    AUTO_REPLY_TEXTS[intent]?.[language === "en" ? "en" : "ar"];
  if (!template || !order) return null;
  return template.replaceAll("{{1}}", order);
}

// Language follows the button the customer tapped: the English
// template's buttons (Confirm/Cancel) -> EN, the Arabic template's
// buttons (تأكيد/إلغاء) -> AR. Digit replies belong to the manual
// (Arabic) message -> AR. Anything else defaults to Arabic, same as
// the admin page's reconstruction.
export function detectAutoReplyLanguage({ buttonId, text } = {}) {
  if (buttonId === "Confirm" || buttonId === "Cancel") return "en";
  if (buttonId === "تأكيد" || buttonId === "إلغاء") return "ar";
  if (text === "1" || text === "2") return "ar";
  return "ar";
}

// ---- Auto-send: the Arabic confirmation right after an order ----
//
// Called from POST /api/create-order next to the emails/FCM
// notifications. Never throws: any failure is logged and the order
// still succeeds. Returns { ok, wamid } on a send, or
// { ok: false, skipped } / { ok: false, error } otherwise.
export async function sendOrderConfirmationWhatsApp({
  orderId,
  orderNumber,
  total,
  phone,
  isTest,
}) {
  try {
    if (isTest === true) {
      return { ok: false, skipped: "test_order" };
    }
    const number =
      typeof orderNumber === "string" && orderNumber.trim()
        ? orderNumber.trim()
        : typeof orderId === "string" && orderId.trim()
          ? orderId.trim()
          : null;
    if (!number) return { ok: false, skipped: "missing_order_number" };
    const totalText = formatBareTotal(total);
    if (totalText === null) {
      return { ok: false, skipped: "invalid_total" };
    }
    const address = normalizeWhatsAppPhone(phone);
    if (!address) return { ok: false, skipped: "invalid_phone" };
    if (!process.env.WHATSAPP_ACCESS_TOKEN) {
      return { ok: false, skipped: "not_configured" };
    }
    const idForClaim =
      typeof orderId === "string" && orderId.trim() ? orderId.trim() : number;
    if (!(await claimWhatsappAutoConfirm(idForClaim))) {
      return { ok: false, skipped: "already_sent" };
    }

    const sent = await sendWhatsAppTemplate({
      to: address,
      template: WHATSAPP_CONFIRM_TEMPLATE,
      language: "ar",
      parameters: [number, totalText],
    });
    if (!sent.ok) {
      // Let a later create-order retry send it: the template never
      // reached the customer.
      await releaseWhatsappAutoConfirm(idForClaim);
      return { ok: false, error: sent.error, metaCode: sent.metaCode };
    }

    // Record wamid -> order at send time: the Cancel path needs this
    // link to resolve the order from a reply's contextId. A record
    // failure must not fail the order (the send already happened;
    // the phone fallback still resolves it).
    try {
      await firestoreAdminSet(
        WHATSAPP_CONFIRMATIONS_COLLECTION,
        sent.wamid,
        {
          wamid: sent.wamid,
          orderId: idForClaim,
          orderNumber: number,
          phone: address,
          template: WHATSAPP_CONFIRM_TEMPLATE,
          sentAt: new Date().toISOString(),
        },
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "whatsapp_send",
          code: "CONFIRMATION_LINK_STORE_FAILED",
          orderId: idForClaim,
          wamid: sent.wamid,
          error: error && error.message ? error.message : String(error),
        }),
      );
    }

    console.error(
      JSON.stringify({
        event: "whatsapp_send",
        code: "AUTO_CONFIRM_SENT",
        orderId: idForClaim,
        wamid: sent.wamid,
      }),
    );
    return { ok: true, wamid: sent.wamid };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "whatsapp_send",
        code: "AUTO_CONFIRM_FAILED",
        error: error && error.message ? error.message : String(error),
      }),
    );
    return { ok: false, error: "unexpected" };
  }
}
