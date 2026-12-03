# Bosta manual send — إرسال الطلبات إلى بوسطة يدويًا

## What this is

A manual "Send to Bosta" button on the admin order details page. It
replaces the manual Magex entry step: instead of copying the order into
the Magex dashboard, staff click one button and the order is created as
a Bosta delivery. Bosta replaces Magex for shipping; the Magex watcher
keeps running until this is deployed, then it is stopped.

Manual only for now. The automatic mode (send when an order becomes
"جاهز للشحن") reuses the same send function and is a separate step.

## Setup needed before this works in production (owner step)

The site needs its own copy of the Bosta API key as a Cloudflare secret.
The key stored in Muse's connector cannot be read out, so set it again
on the site:

```text
wrangler secret put BOSTA_API_KEY
```

(paste the Read/Write API key from the Bosta dashboard: Settings →
API Integration → Create API key, Read/Write scope), or add it in the
Cloudflare dashboard under Workers & Pages → windeg → Settings →
Variables as a secret named `BOSTA_API_KEY`. Without it the route
answers `bosta_not_configured` and sends nothing. Never put the key in
the repo, in code, in tests or in logs.

## How it works

- Button: `src/app/admin/orders/[id]/BostaSendPanel.js`, rendered under
  the header of `src/app/admin/orders/[id]/page.js`. Visible only to
  staff with `orders.edit`. It shows the Bosta tracking number once
  sent, and a clear Arabic reason when sending is blocked.
- Route: `POST /api/admin/orders/[id]/send-to-bosta`. Gates, in order:
  `orders.edit`; WIND orders only; fulfillment must be `prepared`
  (جاهز للشحن); the order must not already be with a shipper
  (`bostaTrackingNumber`, `bostaDeliveryId`, `magexSubmittedAt`,
  `magexShipmentId`). On success it stores `bostaTrackingNumber`,
  `bostaDeliveryId`, `bostaSubmittedAt`, `bostaSubmittedBy` and a
  `bostaHistory` entry, and flips `Fulfillment Status` to `shipped`
  (تم الشحن) — the same rule the Magex watcher follows. The write uses
  the optimistic `version` precondition (409 on conflict). If the
  Bosta delivery was created but the store write conflicts, the route
  returns the tracking number instead of creating a second shipment.
- Send logic: `src/lib/bostaSend.js`. `sendOrderToBosta({ order, area,
  apiKey })` is the single send entry point — the future automatic mode
  calls this same function. Payload: type 10 (Deliver), COD = order
  total, or 0 when `Financial Status` is `paid`; receiver from
  `Billing Name` + `Phone`; `dropOffAddress` from the order address;
  `specs` Small with the items description and count;
  `businessReference` = the WIND order number. COD above 30000 EGP is
  refused (Bosta cap).
- Zone mapping: `src/lib/bostaZones.js`. The 27 WIND governorates map
  1:1 to Bosta cities. Area names are matched exactly (Arabic
  normalised) against a seed built from live Bosta lists: 96
  district-level and 17 zone-level areas. Names that match several
  districts (e.g. المنتزه in Cairo and Alexandria) are deliberately
  unseeded. When no district matches, the route answers
  `bosta_zone_unmapped` with the city, and the UI opens a picker fed by
  `GET /api/admin/bosta/districts?cityId=...` (live Bosta lists,
  grouped by zone). A zone never gets guessed.
- Tests: `tests/bostaZones.test.js`, `tests/bostaSend.test.js`,
  `tests/adminOrderBostaRoute.test.js`,
  `tests/adminBostaDistrictsRoute.test.js`. No test calls the real
  Bosta API — creating a delivery is a real shipment.

## Testing after deploy (acceptance)

1. Pick a real order in state `prepared` with a mapped area (e.g.
   المعادي، القاهرة) and click "إرسال إلى بوسطة". The tracking number
   appears on the page, the order becomes `تم الشحن`, and the delivery
   shows in the Bosta dashboard with the right receiver, address and
   COD.
2. Click again on the same order: refused (`order_already_with_shipper`).
3. An order in state `unfulfilled`: the button shows the "not ready"
   reason and does not send.
4. An order with an unmapped area (e.g. التجمع الخامس): the picker
   opens; pick a district and confirm — the delivery is created with
   that district.
5. A paid card order: COD 0 in Bosta. A COD order: COD = order total.

## Flipping to automatic later

Call `sendOrderToBosta` from a watcher that picks up `prepared` orders
(the Magex watcher is the template), behind a setting (manual /
automatic). The route and the UI need no change for that; the watcher
reuses the same gates by loading the order and checking the same
conditions before calling send.

## Guards before merge (PR #100 review)

- **InstaPay never ships with COD.** An InstaPay order is created with
  `Financial Status: pending` (`src/lib/durableCheckout.js`), so sending
  it to Bosta before the transfer is confirmed would make Bosta collect
  the same money again as cash. The route answers
  `bosta_instapay_unconfirmed` (403) until the order is marked `paid`.
- **One shipment per order.** The route writes `bostaSendLockedAtMs` with
  a version precondition before calling Bosta, so two concurrent clicks
  cannot create two shipments (`order_send_in_progress`, 409). A lock
  older than 10 minutes is treated as abandoned and can be taken over.
  The payload also sends `uniqueBusinessReference`, so Bosta can refuse a
  duplicate of the same order number.
- **Recovery when the write fails.** If Bosta created the shipment but the
  Firestore write failed, the send route returns the tracking number and
  the panel opens a manual form. `POST /api/admin/orders/[id]/bosta-tracking`
  writes the same fields as a successful send (tracking number, delivery
  id, history entry marked `manual`, `Fulfillment Status: shipped`) and
  never calls Bosta.
