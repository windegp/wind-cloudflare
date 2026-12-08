# WhatsApp webhook receiver — مستقبل ردود واتساب

## What this is

Meta WhatsApp Cloud API calls the site when a customer answers a WIND
order-confirmation message (taps Confirm/Cancel, or writes a free-form
message). The receiver stores every inbound reply in Firestore so the
shop can see it and act on it. It replaces the standalone Worker that
was built first but could not be deployed (the Cloudflare connector
token has read-only scopes, and the dashboard sign-in looped on Google
verification).

## Setup needed before this works in production (owner step)

Add the verify-token secret on the windeg Worker — the same value
already shared with Islam on 2026-12-08 for the standalone Worker
attempt (do not put the value in the repo, in code, in tests, or in
logs):

```text
wrangler secret put WHATSAPP_VERIFY_TOKEN
```

or add it in the Cloudflare dashboard under Workers & Pages → windeg →
Settings → Variables as a secret named `WHATSAPP_VERIFY_TOKEN`. Without
it, GET verification answers 403 and Meta cannot subscribe the webhook.

Then register the callback in Meta (WhatsApp Manager / App Dashboard →
WhatsApp → Configuration): callback URL
`https://www.windeg.com/api/whatsapp/webhook`, verify token = the same
value, and subscribe to the `messages` field.

## How it works

- Route: `GET` + `POST /api/whatsapp/webhook`
  (`src/app/api/whatsapp/webhook/route.js`).
  - `GET` — Meta verification handshake: `hub.mode=subscribe` and
    `hub.verify_token` equal to `WHATSAPP_VERIFY_TOKEN` → the
    `hub.challenge` is returned as plain text, 200. Anything else → 403
    (fail closed, including when the secret is missing).
  - `POST` — Meta webhook events. Each inbound message is stored as a
    document in the `whatsappReplies` collection (doc id = the message
    wamid) via `firestoreAdminSet`, which uses the Service Account and
    bypasses Firestore Security Rules. Fields: `id`, `from`,
    `timestamp`, `receivedAt` (ISO), `type`, `text`, `buttonText`,
    `buttonId`, `contextId` (the wamid of the template message the reply
    answers), `rawJson` (the full message as a JSON string — the admin
    store only keeps flat fields). Delivery statuses
    (`sent`/`delivered`/`read`) are logged only, never stored.
  - Always answers 200 to POST, even when a write fails (the failure is
    logged as `STORE_FAILED`) — a 5xx would make Meta retry the event.
- Parsing: `src/lib/whatsappWebhook.js` — pure functions
  (`pickWhatsappButton`, `toWhatsappReplyRecord`,
  `extractWhatsappEvents`), unit-tested in isolation.
- Read path: `GET /api/admin/whatsapp/replies`
  (`src/app/api/admin/whatsapp/replies/route.js`) — staff with
  `orders.view` list the 50 most recent replies, newest first. No
  client code reads the collection; Firestore console is the fallback
  read path.
- No middleware blocks the route: `src/middleware.js` is a no-op with an
  empty matcher.

## v1 limits (deliberate)

- Sends NO WhatsApp message of any kind: no auto "Order Confirmed!"
  follow-up, no forward, no notification. Only receive + store + log.
- No `X-Hub-Signature-256` validation (no app secret available in the
  repo). Follow-up: add the app secret as a Cloudflare secret and verify
  the signature on POST before storing.
- The reply does not by itself say which order it confirms: the button
  reply carries `contextId` (the template message wamid). The sender
  (the future order-confirmation automation) must record
  wamid → order number when it sends, so a reply can be matched to its
  order. Until then, match by customer phone + recent sends.

## Testing after deploy (acceptance)

1. Merge the PR and confirm the deploy (Cloudflare dashboard →
   Workers & Pages → windeg → Deployments, then
   `curl https://www.windeg.com/api/whatsapp/webhook` — GET without
   params answers 403, which proves the route is live).
2. Add the `WHATSAPP_VERIFY_TOKEN` secret (above) and register the
   callback URL in Meta; Meta's "Verify and save" must succeed.
3. Send the approved English template to Islam's number
   (`wind_order_confirmation_v2`, test order number), tap Confirm, then
   tap Cancel on a second test send.
4. Check `GET /api/admin/whatsapp/replies` (signed in as admin) or the
   Firestore console (`whatsappReplies` collection): both taps appear
   with `buttonText` Confirm/Cancel, the right `from` number, and a
   `contextId` equal to the sent template message's wamid.
5. No live customer message may be sent before steps 1–4 pass.
