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

Add two secrets on the windeg Worker — the verify-token value already
shared with Islam on 2026-12-08 for the standalone Worker attempt (do
not put either value in the repo, in code, in tests, or in logs):

```text
wrangler secret put WHATSAPP_VERIFY_TOKEN
wrangler secret put WHATSAPP_APP_SECRET
```

or add them in the Cloudflare dashboard under Workers & Pages → windeg
→ Settings → Variables as secrets named `WHATSAPP_VERIFY_TOKEN` and
`WHATSAPP_APP_SECRET`. Without the verify token, GET verification
answers 403 and Meta cannot subscribe the webhook. Without the app
secret, POST answers 401 and nothing is stored.

- `WHATSAPP_APP_SECRET` is the Meta App Secret (App Dashboard →
  Settings → Basic → App Secret). Islam adds it himself — it is never
  sent in chat and never stored in the repo.

Then register the callback in Meta (WhatsApp Manager / App Dashboard →
WhatsApp → Configuration): callback URL
`https://windeg.com/api/whatsapp/webhook`, verify token = the same
value, and subscribe to the `messages` field. Use the apex domain
(`windeg.com`): `www` 301-redirects to the apex and Meta needs a
direct 200 for verification.

## How it works

- Route: `GET` + `POST /api/whatsapp/webhook`
  (`src/app/api/whatsapp/webhook/route.js`).
  - `GET` — Meta verification handshake: `hub.mode=subscribe` and
    `hub.verify_token` equal to `WHATSAPP_VERIFY_TOKEN` → the
    `hub.challenge` is returned as plain text, 200. Anything else → 403
    (fail closed, including when the secret is missing).
  - `POST` — Meta webhook events. The sender is authenticated first:
    the route reads the raw body, verifies the `X-Hub-Signature-256`
    header (HMAC-SHA256 of the raw body, keyed by
    `WHATSAPP_APP_SECRET`) with a timing-safe compare, and answers 401
    — storing nothing — on a missing/invalid signature or a missing
    secret. Only then is the body parsed. Without this, anyone who
    knows the URL could forge replies (even fake "confirmations") into
    Firestore. Each inbound message is stored as a document in the
    `whatsappReplies` collection (doc id = the message wamid) via
    `firestoreAdminSet`, which uses the Service Account and bypasses
    Firestore Security Rules. Fields: `id`, `from`, `timestamp`,
    `receivedAt` (ISO), `type`, `text`, `buttonText`, `buttonId`,
    `intent` ("confirm"/"cancel" for the template buttons — derived
    from the button id via `BUTTON_INTENT_MAP`, never from the display
    text; "reschedule" for a digit reply of "3"; null for other
    free-form text — see below), `contextId` (the wamid of the template
    message the reply answers), `rawJson` (the full message as a JSON
    string — the admin store only keeps flat fields). Delivery statuses (`sent`/`delivered`/`read`) are stored
    in the `whatsappStatuses` collection (doc id = the message wamid;
    sent → delivered → read merge into the latest state) — never
    console-log-only, because the production build strips
    `console.log` (`removeConsole` in next.config), so a log line is
    not a record.
  - Always answers 200 to a verified POST, even when a write fails (the failure is
    logged via `console.error`, which survives `removeConsole`) — a 5xx would make Meta retry the event.
- Parsing: `src/lib/whatsappWebhook.js` — pure functions
  (`pickWhatsappButton`, `toWhatsappReplyRecord`,
  `toWhatsappStatusRecord`, `normalizeWhatsappIntent`,
  `verifyWhatsappSignature`, `extractWhatsappEvents`), unit-tested in
  isolation. The signature check reuses the repo's Kashier HMAC pattern
  (`verifyHmacSha256` in `src/lib/cryptoFallback.js`, timing-safe
  compare).
- Read path: admin page `/admin/whatsapp`
  (`src/app/admin/whatsapp/page.js`, in the sidebar as "ردود واتساب",
  `orders.view` gate via `ROUTE_PERMISSIONS` in `src/lib/rbac.js`).
  It shows one collapsed card per conversation — customer name, phone,
  reply status, and an arrow to expand the order details, the
  conversation thread, the delivery state, and the delete button.
  Cards are conversations, not raw replies: a reply that arrived
  (`whatsappReplies`) or a confirmation sent via the Cloud API with no
  reply yet (`whatsappStatuses` with no matching reply, "في انتظار
  الرد"). The customer name and the order come from the Orders
  collection, matched by phone (most recent order for that phone — see
  the limits below). The page has search by phone/order number/name,
  filters by reply status, per-card delete and multi-select bulk delete
  (checkbox beside the name; both with a confirmation step), copy
  phone/order-number buttons, and all times rendered in Africa/Cairo
  explicitly. Data comes from `GET /api/admin/whatsapp/replies`
  (`src/app/api/admin/whatsapp/replies/route.js`) — staff with
  `orders.view` can read; deleting needs `orders.edit`, so the
  view-only role cannot erase replies — and deletes go through
  `DELETE` on the same route (single `{id}` or bulk
  `{ids, contextIds, statusIds}`, each capped at 50; deleting a reply
  also deletes the delivery-status record of the message it answered
  and the status record the reply was linked to — a free-text reply has
  no `contextId`, so `statusIds` is what removes its delivery record —
  so the conversation does not reappear as "waiting"; every successful
  delete is logged with the acting uid). The page hides every delete
  affordance — the checkbox, the bulk bar and the per-card delete —
  for anyone without `orders.edit` (the view-only role), so nobody
  sees a button that answers 403. Pure
  conversation-building, phone matching, and Cairo-date helpers live in
  `src/lib/whatsappReplies.js`. No client code reads the collections;
  Firestore console is the fallback read path.
- No middleware blocks the route: `src/middleware.js` is a no-op with an
  empty matcher.

## v1 limits (deliberate)

- Sends NO WhatsApp message of any kind: no auto "Order Confirmed!"
  follow-up, no forward, no notification. Only receive + store.
- Digit replies (1/2/3) map per Islam's definition (2026-12-08):
  1 = confirm (تأكيد), 2 = cancel (إلغاء), 3 = reschedule (تغيير
  الموعد) — `DIGIT_INTENT_MAP` in `src/lib/whatsappWebhook.js`. The
  automatic template message does NOT include digit instructions —
  digits belong to the manual confirmation message — so digit replies
  are a fallback path, but they are mapped whenever they arrive via
  the webhook. Other free-form text still has no guessed intent.
- The reply does not by itself say which order it confirms: the button
  reply carries `contextId` (the template message wamid). The sender
  (the future order-confirmation automation) must record
  wamid → order number when it sends, so a reply can be matched to its
  order exactly. Until then, the admin page matches by customer phone
  (most recent order for that phone) — best-effort: if a customer has
  several orders, the shown order may differ from the confirmed one.
  Manual WhatsApp-app sends leave no record anywhere, so they never
  produce a "waiting" card — those cards exist only for Cloud-API
  sends, whose delivery statuses are stored.
- The exact text of a sent confirmation is not stored anywhere
  (statuses keep only the delivery state). The admin page therefore
  rebuilds the outgoing bubble from the linked order and the approved
  template (`reconstructOutgoing` in `src/lib/whatsappReplies.js`):
  the template is fixed, the parameters are the real order number
  and total, so the shown text is the exact approved template — the
  language is inferred from the reply button (Confirm/Cancel →
  English, تأكيد/إلغاء → Arabic, Arabic default otherwise). A
  conversation with no linked order (e.g. a test message to Islam's
  own number) still shows the factual summary (order, total,
  delivery state, time), never invented text. Storing a snapshot of
  the sent template at send time is NOT done here: sends today happen
  via the manual connector script (no Firestore write credentials)
  or the WhatsApp app (no record at all). It should ride with the
  future automatic-send worker (Cloudflare-side, with Firestore
  access).
- Coordination note: order confirmations are currently sent manually
  from the WhatsApp Business app, so customer replies go to the app,
  not to this webhook. The receiver starts paying off when sending
  moves to the Cloud API number — until then it only sees replies to
  Cloud API sends (tests included).
- Known limit, recorded and not fixed here: the replies and statuses
  reads (`firestoreAdminList`) are single-page lists — no `pageSize`,
  no `nextPageToken` — in document-id order, sorted in memory after
  the read. They are correct while each collection stays under
  Firestore's page cap and go stale silently past it. Only matters at
  scale; a paginated read is a separate change.

## Testing after deploy (acceptance)

1. Merge the PR and confirm the deploy (Cloudflare dashboard →
   Workers & Pages → windeg → Deployments). Then prove the route is
   live and verifying signatures: an unsigned POST must answer 401
   from the application itself (proving the route is live and the
   signature check runs):
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST \
     https://windeg.com/api/whatsapp/webhook \
     -H "Content-Type: application/json" \
     -d '{"object":"whatsapp_business_account","entry":[]}'
   ```
   Expect `401`. Do NOT use a bare GET expecting 403 as the liveness
   check — Cloudflare returns 403 on any path, so it proves nothing
   about this route.
2. Add the `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` secrets
   (above) and register the callback URL in Meta; Meta's "Verify and
   save" must succeed.
3. Send the approved English template to Islam's number
   (`wind_order_confirmation_v2`, test order number), tap Confirm, then
   tap Cancel on a second test send.
4. Check the admin page `/admin/whatsapp` (signed in as admin) or
   `GET /api/admin/whatsapp/replies` or the Firestore console
   (`whatsappReplies` collection): both taps appear with `buttonText`
   Confirm/Cancel, the right `from` number, `intent` confirm/cancel,
   and a `contextId` equal to the sent template message's wamid. The
   delivery statuses land in `whatsappStatuses`.
5. No live customer message may be sent before steps 1–4 pass.
