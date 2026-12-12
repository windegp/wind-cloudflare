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

Add three secrets on the windeg Worker — the verify-token value already
shared with Islam on 2026-12-08 for the standalone Worker attempt (do
not put either value in the repo, in code, in tests, or in logs):

```text
wrangler secret put WHATSAPP_VERIFY_TOKEN
wrangler secret put WHATSAPP_APP_SECRET
wrangler secret put WHATSAPP_ACCESS_TOKEN
```

or add them in the Cloudflare dashboard under Workers & Pages → windeg
→ Settings → Variables as secrets named `WHATSAPP_VERIFY_TOKEN`,
`WHATSAPP_APP_SECRET` and `WHATSAPP_ACCESS_TOKEN`. Without the verify token, GET verification
answers 403 and Meta cannot subscribe the webhook. Without the app
secret, POST answers 401 and nothing is stored. Without the access
token, the reply route (below) answers 503 and no reply can be sent.

- `WHATSAPP_APP_SECRET` is the Meta App Secret (App Dashboard →
  Settings → Basic → App Secret). Islam adds it himself — it is never
  sent in chat and never stored in the repo.
- `WHATSAPP_ACCESS_TOKEN` is the permanent system-user token for the
  Meta app WIND Shopping — the same token the VM connector script
  already uses for sends. Islam adds it himself; Muse hands him the
  value in a masked copy widget, never in plain text and never in the
  repo.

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
  It shows one conversation per customer, keyed by phone number: every
  reply (`whatsappReplies`) and every confirmation sent via the Cloud
  API (`whatsappStatuses`) becomes a message inside that customer's
  thread instead of its own card. The thread's state badge is the
  customer's latest intent only (confirm then cancel shows "تم الإلغاء",
  and the earlier confirm stays in the message history). Each row shows
  the name, the phone, the last message preview, the state badge and the
  unread count, newest activity first. Unread counts customer messages
  that arrived after staff last opened that conversation: opening it
  writes one marker per phone (`whatsappReads`, doc id = the normalised
  phone) through `POST /api/admin/whatsapp/read`, gated by `orders.view`
  — the marker is a per-conversation "seen" stamp, not a change to any
  business record. The customer name and the order come from the Orders
  collection, matched by phone (most recent order for that phone — see
  the limits below). The page has search by phone/order number/name
  (search always covers the archived conversations too), filters by
  state, a tab per list (المفتوحة / المؤرشف), per-conversation delete
  and multi-select bulk delete (checkbox beside the name; both with a
  confirmation step), copy phone/order-number buttons, and all times
  rendered in Africa/Cairo explicitly.
- Phone matching uses one normaliser, `normalizePhoneForMatch` in
  `src/lib/whatsappReplies.js`: `01055351494`, `201055351494`,
  `+201055351494`, `00201055351494` and `2001055351494` all become the
  same key `01055351494`, so the thread, the order match, the test-phone
  check, the read marker and the reply address all agree. Anything that
  is not an Egyptian mobile is returned unchanged, so no comparison
  behaves differently than before. The reply route keeps using
  `normalizeWhatsAppPhone` for the Meta address and falls back to the
  same normaliser only when that rejects an otherwise valid local
  mobile.
- Archiving is derived at read time in `buildThreads` — no record is
  deleted, moved or rewritten, and the archived list is the same data
  with a different filter. A conversation is archived when it has had no
  activity for 14 days, or when the matched order is in a terminal
  state ("Fulfillment Status" of `delivered` or `cancelled`, normalised
  by `src/lib/fulfillmentStatus.js`) and 3 days have passed. Archived
  conversations leave the default list, stay under the archived tab, and
  stay in search.
- Data comes from `GET /api/admin/whatsapp/replies`
  (`src/app/api/admin/whatsapp/replies/route.js`), which returns
  `threads` (open) and `archived`, each capped at 50 — staff with
  `orders.view` can read; deleting needs `orders.edit`, so the
  view-only role cannot erase replies — and deletes go through
  `DELETE` on the same route (single `{id}` or bulk
  `{ids, contextIds, statusIds}`, each capped at 50; deleting a
  conversation collects those ids from every message in its thread, so a
  reply, its answered-message status record and its own status record
  all go — a free-text reply has no `contextId`, so `statusIds` is what
  removes its delivery record — and the thread does not reappear as
  "waiting"; every successful delete is logged with the acting uid).
  `ids` may be empty when `contextIds` or `statusIds` are given: a
  conversation still "waiting" for a reply has no `whatsappReplies` doc,
  so its status ids are the only records to remove (a fully empty
  request is still rejected). The response returns `threads` — the
  thread ids (normalised phones) whose records were removed — and
  `deletedDocs`, every document id actually deleted; the page is keyed
  by phone, not by document id, so it drops the rows by thread id from
  both the open and the archived list. The
  page hides every delete affordance — the checkbox, the bulk bar and the
  per-conversation delete — for anyone without `orders.edit` (the
  view-only role), so nobody sees a button that answers 403. Pure
  thread-building, phone matching, archive rules and Cairo-date helpers
  live in `src/lib/whatsappReplies.js`. In the thread, a line wrapped in
  single asterisks (starts and ends with `*`, no other `*` inside, not
  blank inside) is shown bold without the asterisks, the way WhatsApp
  renders it; every other line is shown exactly as stored
  (`src/lib/whatsappTextFormat.js`, display only — the stored text,
  what was sent, the list preview and search are unchanged). No client
  code reads the collections; Firestore console is the fallback read
  path.
- No middleware blocks the route: `src/middleware.js` is a no-op with an
  empty matcher.

## Replying from the admin page

The Business Suite inbox cannot be used for WhatsApp replies — its
WhatsApp section is blocked by a Meta Commerce Policy restriction on
the WIND Shopping business (verified 2026-12-09) — so the reply box
lives on `/admin/whatsapp` itself.

- Route: `POST /api/admin/whatsapp/reply`
  (`src/app/api/admin/whatsapp/reply/route.js`), gated by
  `orders.edit` (owner/admin/orders staff; the view-only role never
  sees the box — `GET /api/admin/whatsapp/replies` returns
  `canReply` alongside `canDelete`). The client sends only
  `{ conversationId, text }` — never a phone number: the server
  resolves the recipient from Firestore (`whatsappReplies` first,
  then `whatsappStatuses`), so a staff member cannot message an
  arbitrary number. Because a thread is keyed by phone, the page sends
  the thread's `replyTargetId`, which is a real document id from one of
  those two collections (`buildThreads` keeps it for exactly this).
  Text is 1–4096 characters, trimmed.
- Send: `POST https://graph.facebook.com/v22.0/1506822452515307/messages`
  with `Authorization: Bearer ${WHATSAPP_ACCESS_TOKEN}`, body
  `{ messaging_product: "whatsapp", to, type: "text", text:
  { preview_url: false, body } }`. Success returns the wamid
  (`messages[0].id`). The token is never in a query string, a log,
  or the repo.
- Storage: after a successful Meta send, the reply is stored in the
  `whatsappSent` collection (doc id = wamid; fields `id`, `to`,
  `text`, `sentAt`, `sentBy`, `conversationId`), so the thread can
  show it as an outgoing bubble. A store failure after a successful
  send still answers 200 with `stored: false` — never present a sent
  message as failed. Delivery ticks come from the existing
  `whatsappStatuses` map by wamid (the webhook already stores
  statuses for outbound messages). Deleting a conversation also
  deletes its linked `whatsappSent` docs.
- Rate limit and retries: `WHATSAPP_REPLY` in `src/lib/rateLimit.js`
  caps sends at 20 per minute per IP (each reply costs a WhatsApp
  conversation, so the ceiling is deliberately low). The page sends a
  per-attempt `sendId`; a successful send is recorded in KV
  (`idempotency_wa_reply_<uid>_<sendId>`, 10 minutes) and replayed for
  the same `sendId` instead of sending twice, and an in-flight marker
  (`write_guard_wa_reply_<uid>_<sendId>`, 90 seconds) answers 409
  `reply_in_flight` while the first attempt is still running. Both keys
  use the KV prefixes that carry a TTL; any other prefix would be
  stored forever.
- `whatsappSent` is read with `firestoreAdminListAll`, which follows
  `nextPageToken` up to 10 pages (3000 docs) and logs
  `SENT_LIST_TRUNCATED` if there is more, so sent bubbles do not
  silently vanish after the first 300 documents.
- 24-hour window: free-form text only works inside an open 24-hour
  customer-service window (a window opens on the customer's last
  inbound message). Outside it Meta rejects the send with error
  `131047`, mapped to `outside_24h_window` — the page shows a clear
  Arabic error and the text stays in the box. There is no template
  fallback in v1: re-opening the window needs a fresh template
  confirmation (sent via the API), which the customer must answer.
- UI: the reply box (textarea + "إرسال" button) sits inside the
  expanded card, under the thread — on reply cards and waiting cards
  alike, and on test cards too (replying there messages Islam's own
  number, the safest acceptance test). Enter inserts a newline;
  sending happens only via the button. On success the new bubble
  appears in the thread immediately (optimistic append, no reload).

## Automatic sending (auto-send, auto-reply, auto-cancel)

Approved by Islam 2026-12-10: the confirmation goes out by itself
the moment an order is placed, and a customer's Confirm/Cancel tap
gets an automatic answer. Shared helper: `src/lib/whatsappSend.js`
(Meta template + text sends, KV once-only claims, approved texts).

- Auto-send — `POST /api/create-order`, next to the emails/FCM
  notifications, after the order is confirmed/stored. Sends the
  Arabic template `wind_order_confirmation_ar_v2` (same as the
  2026-12-09 manual batch): {{1}} = the order's display number,
  {{2}} = bare total. The number comes from the order document
  (`displayOrderNumber`): the order's own `Order Number` when it has
  one (imported orders, e.g. 1003), otherwise the WIND order number
  the customer already sees in the email and the push (e.g.
  WIND-1754…). A document key is never used as an order number: if
  the order has no display number the send is skipped and logged.
  Fires for COD, InstaPay and paid `card_success`; the `card`
  (iframe) step returns before it, so no confirmation goes out
  before payment. It runs off the response path —
  `dispatchInBackground` hands it to the Worker's `waitUntil`, so a
  slow or failing Meta call never delays the customer's checkout
  response (outside a Worker, in dev and tests, it is awaited).
  Guards: skipped for test orders (`isTest === true`), for a
  missing/invalid customer phone, and after the first send — exactly
  one send per order via a dedicated KV claim
  (`whatsapp_auto_confirm_<orderId>`, 24h TTL, fails open).
  At send time it records wamid → order in the
  `whatsappConfirmations` collection (doc id = wamid; fields
  `wamid`, `orderId`, `orderNumber`, `phone`, `template`, `sentAt`).
  A send failure never fails the order (logged, checkout continues);
  a Meta failure releases the claim so a retry can send. Cost:
  $0.0036 per template message (Utility, Egypt).
- Auto-reply — `POST /api/whatsapp/webhook`, after a reply is stored
  with intent `confirm` or `cancel` (button id or digit 1/2). The
  approved texts, verbatim ({{1}} = order number). Three lines each,
  sent as one free-form text message: the first line is wrapped in
  asterisks, which WhatsApp renders bold, and the lines are separated
  by `\n`. The no-number variants (`AUTO_REPLY_NO_NUMBER_TEXTS`, sent
  when the order has no display number) follow the same three lines
  without the order number.
  - Confirm EN — line 1: "*Order Confirmed!*", line 2: "Your order
    #{{1}} from WIND Shopping is confirmed ✅", line 3: "Thank you for
    your trust"
  - Confirm AR — line 1: "*تم تأكيد الطلب!*", line 2: "طلبك رقم #{{1}}
    من WIND Shopping تم تأكيده ✅", line 3: "شكراً لثقتك"
  - Cancel EN — line 1: "*Order Cancelled!*", line 2: "Your order
    #{{1}} from WIND Shopping is cancelled ✅", line 3: "Thank you for
    letting us know"
  - Cancel AR — line 1: "*تم إلغاء الطلب!*", line 2: "طلبك رقم #{{1}}
    من WIND Shopping تم إلغاؤه ✅", line 3: "شكراً لإبلاغنا"
  The number in the text is read literally from the
  `whatsappConfirmations` record the auto-send wrote (or, on the
  phone fallback, from the order document's own number). When there
  is no display number the same text goes out without a number
  (`AUTO_REPLY_NO_NUMBER_TEXTS`) — never with a document id.
  Language follows the button tapped (EN buttons → EN, AR buttons →
  AR, digit replies → AR). One auto-reply per (order, intent), so a
  double tap answers once: the marker is CLAIMED before the Meta call,
  so two concurrent deliveries of the same tap cannot both send, and
  it is released when the send fails or is skipped, so a failed send
  never blocks a retry. The sent text is stored in `whatsappSent`
  (`sentBy: "auto"`, `conversationId` = the inbound reply wamid) so
  the thread shows it as an outgoing bubble. No auto-reply for
  free-text messages, reschedule (digit 3), or replies with no
  linked order (never guess an order number). Test orders and the
  test phone (Islam's own number) DO get the reply, so the behaviour
  can be seen on a real phone; only auto-cancel is disabled for
  tests. The webhook still answers 200 when the send fails. No
  template fallback in v1 — the tap itself opens the 24h service
  window, so plain text is allowed.
- Auto-cancel — on Cancel with a linked order, the order is set to
  "ملغي" (`"Fulfillment Status": "cancelled"`) only when the admin
  edit route would allow it: `data_source === "WIND_Web"`, status
  still "لم يتم التجهيز" (`unfulfilled`), and no Magex
  (`magexSubmittedAt`/`magexShipmentId`) or Bosta
  (`bostaTrackingNumber`/`bostaDeliveryId`) submission marker. It
  also requires an UNPAID order — `Financial Status` is `pending`
  and the method is COD or InstaPay. A paid order is never
  auto-cancelled: the money was taken, so the cancellation and the
  refund are the staff's to do together. Any unclear payment state
  is treated as paid, and test orders are never auto-cancelled. The
  write uses the same server-side commit with the version
  precondition, so a concurrent edit wins instead of being
  clobbered. When the order cannot be auto-cancelled, nothing is
  changed and the customer gets the approved follow-up text instead
  (AR: "تم استلام طلب الإلغاء، وسيتواصل معك فريقنا للتأكيد." / EN:
  "We received your cancellation request — our team will contact
  you to confirm."), leaving the reply visible for staff. One
  exception: when the order is ALREADY cancelled at the moment of the
  reply (a previous attempt cancelled it and its WhatsApp send
  failed, so the retry runs on a cancelled order), the retry sends the
  cancelled text with the order number instead of the follow-up, and
  it never commits a second cancel.

## v1 limits (deliberate)

- The webhook receiver only sends the auto-reply above (and only
  for a stored Confirm/Cancel with a linked order). It never sends a
  forward or a notification. Sending a new
  confirmation happens only through the auto-send in create-order —
  the manual connector script is the fallback for older orders.
- Digit replies (1/2/3) map per Islam's definition (2026-12-08):
  1 = confirm (تأكيد), 2 = cancel (إلغاء), 3 = reschedule (تغيير
  الموعد) — `DIGIT_INTENT_MAP` in `src/lib/whatsappWebhook.js`. The
  automatic template message does NOT include digit instructions —
  digits belong to the manual confirmation message — so digit replies
  are a fallback path, but they are mapped whenever they arrive via
  the webhook. Other free-form text still has no guessed intent.
- The reply is matched to its order exactly through the
  `whatsappConfirmations` record the auto-send writes (wamid →
  order). A reply with no `contextId` (digit replies, free text)
  falls back to the admin page's phone match (most recent order for
  that phone) — best-effort: if a customer has several orders, the
  shown order may differ from the confirmed one. Manual
  WhatsApp-app sends leave no record anywhere, so they never
  produce a "waiting" card — those cards exist only for Cloud-API
  sends, whose delivery statuses are stored.
- The exact text of a sent confirmation is not stored anywhere
  (statuses keep only the delivery state; `whatsappConfirmations`
  keeps the order link, not the text). The admin page therefore
  rebuilds the outgoing bubble from the linked order and the approved
  template (`reconstructOutgoing` in `src/lib/whatsappReplies.js`):
  the template is fixed, the parameters are the real order number
  and total, so the shown text is the exact approved template — the
  language is inferred from the reply button (Confirm/Cancel →
  English, تأكيد/إلغاء → Arabic, Arabic default otherwise). A
  conversation with no linked order (e.g. a test message to Islam's
  own number) still shows the factual summary (order, total,
  delivery state, time), never invented text. A text snapshot of
  the sent template is still NOT stored: the auto-send records the
  wamid → order link (`whatsappConfirmations`), not the text — the
  template is fixed, so the reconstruction is exact. Manual
  connector-script sends and WhatsApp-app sends leave no record.
- Coordination note: order confirmations now go out automatically
  from the Cloud API number (auto-send in create-order), so customer
  replies arrive at this webhook. Older orders confirmed manually
  from the WhatsApp Business app still get their replies in the app,
  not here.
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

## Reply acceptance (after the reply PR merges and deploys)

1. Add the `WHATSAPP_ACCESS_TOKEN` secret (above) and confirm the
   deploy. Without it the reply box answers 503
   `whatsapp_not_configured`.
2. Reply to the WIND-TEST card (Islam's own number) from the page and
   confirm the message arrives on his phone AND shows as an outgoing
   bubble in the thread (with delivery ticks once the status lands).
3. Reply to a real customer's free-text question and confirm delivery
   (ticks + status).
4. Reply after the 24h window and confirm the Arabic error appears
   (needs a stale conversation — or accept the mocked-test evidence
   for the window error).
5. Confirm the viewer role sees no reply box, and orders staff can
   reply.

## Auto-send / auto-reply / auto-cancel acceptance (after merge + deploy)

`WHATSAPP_ACCESS_TOKEN` is already added (Islam, 2026-12-10), so no
new secret is needed. Do NOT place real orders and do NOT message
real customers to test this. Test orders never trigger the
confirmation template, but they DO get the auto-reply, and the test
phone (Islam's own number) always gets it — that is the live path to
watch.

1. The next real (non-test) order gets the Arabic confirmation
   template on the customer's phone within seconds of checkout, with
   the order's display number in it, and a `whatsappConfirmations`
   document appears (doc id = the template wamid) holding `orderId`
   and that `orderNumber`.
2. From a WIND-TEST order on Islam's own number, tap Confirm: the
   approved Confirm text arrives on his phone AND shows as an
   outgoing bubble in the thread. Tap Confirm again: no second text
   (once per order+intent). A failed send leaves no marker, so a
   retry still sends.
3. Tap Cancel on a fresh, still-unprepared, UNPAID order (COD or
   InstaPay not yet confirmed): the order becomes "ملغي" and the
   approved Cancel text arrives. Tap Cancel on a paid order, or on
   one already preparing/shipped/submitted, or on a test order: the
   order is unchanged and the approved follow-up text arrives
   instead.
4. A second checkout call for the same order (thank-you retry) sends
   no second confirmation, and the customer's response is not
   delayed by the WhatsApp send.
