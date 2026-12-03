# Bosta status webhook — حالة الشحنة بترجع لوحدها

## What this is

Bosta posts to `https://windeg.com/api/webhooks/bosta` every time a
shipment changes state (not on creation). The route stores the state on
the order and moves the order's `Fulfillment Status` when the state says
the shipment finished.

What it writes on the order:

| field | meaning |
|---|---|
| `bostaState` | Bosta's numeric state (45, 46, 47, …) |
| `bostaStateName` | Bosta's English name for that state |
| `bostaStateLabel` | the Arabic label shown in admin |
| `bostaStateUpdatedAt` | the event's `timeStamp` (ms) |
| `bostaStateEventKey` | `trackingNumber:state:timeStamp` — the idempotency key |
| `bostaStateSyncedAt` | when we wrote it (Cairo time) |
| `bostaType`, `bostaExceptionReason`, `bostaExceptionCode`, `bostaCollectedCod`, `bostaNumberOfAttempts` | the rest of the event, for support |

## Setup needed before this works in production (owner step)

Two things, both in dashboards I cannot reach:

1. **Cloudflare** → the Pages project → Settings → Environment variables:
   add `BOSTA_WEBHOOK_SECRET` with a long random value (32+ characters),
   for Production (and Preview if you want it there), then redeploy so
   the function picks it up. Until it exists the route answers 500 and
   writes nothing.

2. **Bosta dashboard** → Settings → API Integration → Request OTP →
   Set Up Your Webhook:
   - Webhook URL: `https://windeg.com/api/webhooks/bosta`
   - Authorization key name: `Authorization`
   - Authorization key value: exactly the same value you put in
     `BOSTA_WEBHOOK_SECRET`

   Bosta requires the key name and value together; neither is accepted
   alone.

The route also accepts requests only from Bosta's two published egress
addresses (`34.89.199.241`, `35.246.223.19`, from
docs.bosta.co/docs/how-to/whitelisting), read from `CF-Connecting-IP`.
A request from any other address is rejected with 403 before the body is
read, and a request without that header is rejected too.

## What it does with each state

| Bosta state | `Fulfillment Status` becomes |
|---|---|
| 45 Delivered | `delivered` (تم التسليم) |
| 46 Returned to business | `returned` (مرتجع) |
| 48 Terminated / 49 Canceled | `cancelled` (ملغي) |
| everything else | nothing — the state is stored only |

Rules that keep it safe:

- **Never touches `Financial Status`, `Total`, stock or statistics.** Money
  is not Bosta's business, and a delivered COD shipment does not mean the
  cash was reconciled.
- **Forward only.** A finished order (`delivered`, `returned`, `cancelled`)
  is never overwritten by another finished state. A delivered order that
  later reports "returned" keeps its state field updated and its
  fulfillment status untouched, so a human decides.
- **Manual changes win when they are newer.** The admin list writes
  `fulfillmentUpdatedAtMs` on every manual status change. If that
  timestamp is later than the event's, the event is stored and the
  fulfillment status is left alone.
- **Idempotent and order-safe.** The same event twice is answered 200 and
  written once. An event whose `timeStamp` is not newer than the stored
  one is ignored, so a late duplicate cannot move the order backwards.
- **Order lookup** goes by `bostaTrackingNumber`, then `bostaDeliveryId`,
  then the order `Name` (the `businessReference` we send), then the
  document id. An event for a shipment we do not have answers 200 with
  `ignored: "order_not_found"` so Bosta stops retrying, and logs a
  warning.
- **Version-checked writes.** The write carries the order version; on a
  conflict the route re-reads and decides again once, then answers 503 so
  Bosta retries rather than losing the event.

## Testing it by hand

```bash
curl -X POST https://windeg.com/api/webhooks/bosta \
  -H "Authorization: $BOSTA_WEBHOOK_SECRET" \
  -H "CF-Connecting-IP: 34.89.199.241" \
  -H "Content-Type: application/json" \
  -d '{"_id":"test-id","trackingNumber":12345678,"state":45,"type":"SEND","timeStamp":1689252908261,"businessReference":"WIND-12345-AB"}'
```

The `CF-Connecting-IP` header is only honoured because Cloudflare
overwrites it at the edge; a real request from any other address cannot
fake it. Locally, tests set the header themselves.

## Not included yet

- No outbound call to Bosta from the webhook (nothing is written back).
- No unlink/resend flow: a terminated shipment still leaves the tracking
  number on the order, and the send button stays blocked.
- No `allowToOpenPackage` / COD editing per order.
