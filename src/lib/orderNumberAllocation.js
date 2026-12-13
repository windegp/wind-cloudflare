// ============================================
// 🔢 Order numbers — one shared sequential sequence
// ============================================
//
// Every order gets a small sequential display number. The old Shopify
// store ended around #1850, so the WIND sequence continues from #1851
// and never goes below it, whatever the stored counter says.
//
// The number is a display label only: the WIND-… document id stays the
// payment and replay identity.
//
// How a number is issued, exactly once per order:
//   1. Read Orders/<orderId>. If it already carries a valid number,
//      return it and write nothing — that is what makes a retry, a
//      double submit or a redelivered webhook free.
//   2. Otherwise take the next number: max(stored lastNumber, 1850) + 1,
//      skipping any number whose index document (or an order) already
//      uses it.
//   3. One atomic commit writes all three: the counter, the index
//      document (create-only, the unique marker) and the number on the
//      order (with the version read in step 1, so a concurrent request
//      fails here instead of allocating twice).
//   4. On a write conflict, start again: the next read either finds the
//      number another request just wrote, or sees the moved counter.
//
// The counter is shared with the manual-order flow, which allocates
// through persistVerifiedCheckout, so manual and web orders draw from
// the same sequence and can never collide.

import { validDisplayNumber } from "@/lib/orderDisplayNumber";
import { serverOrderStore } from "@/lib/serverOrderStore";

export const ORDER_NUMBER_COLLECTION = "WindCheckoutEffects";
export const ORDER_SEQUENCE_ID = "order_sequence_v1";

// First number the WIND sequence issues, and the floor the counter may
// never sit below (the counter stores the last ISSUED number).
export const FIRST_ORDER_NUMBER = 1851;
export const SEQUENCE_FLOOR = FIRST_ORDER_NUMBER - 1;

const MAX_ALLOCATION_ATTEMPTS = 8;
const MAX_SKIPS_PER_ATTEMPT = 32;

export const orderNumberIndexId = (number) => `order_number_${number}`;

export class OrderNumberAllocationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "OrderNumberAllocationError";
    this.code = code;
  }
}

// Is this number already spoken for? The index document is the marker a
// previous allocation wrote; an order carrying the number without an
// index document means a record that came from somewhere else (an
// import, or a manual edit), and that must be respected too.
async function numberIsTaken(number, store) {
  const index = await store.get(ORDER_NUMBER_COLLECTION, orderNumberIndexId(number));
  if (index) return true;
  const clash = await store.query("Orders", {
    filters: [{ field: "Order Number", op: "EQUAL", value: number }],
    limit: 1,
  });
  return Array.isArray(clash) && clash.length > 0;
}

export async function allocateOrderNumber(
  orderId,
  { store = serverOrderStore, now = () => new Date() } = {},
) {
  if (typeof orderId !== "string" || !orderId.trim()) {
    throw new OrderNumberAllocationError("INVALID_ORDER_ID", "orderId is required");
  }

  for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt += 1) {
    const order = await store.get("Orders", orderId);
    if (!order || !order.version) {
      throw new OrderNumberAllocationError("ORDER_NOT_FOUND", "order does not exist");
    }
    const current = order.data?.["Order Number"];
    if (validDisplayNumber(current)) {
      return { orderNumber: current, allocated: false };
    }

    if (order.data?.isTest === true) {
      return { orderNumber: null, allocated: false };
    }

    const sequence = await store.get(ORDER_NUMBER_COLLECTION, ORDER_SEQUENCE_ID);
    const stored = sequence?.data?.lastNumber;
    const base =
      Number.isSafeInteger(stored) && stored >= SEQUENCE_FLOOR ? stored : SEQUENCE_FLOOR;

    let candidate = base + 1;
    let free = false;
    for (let skip = 0; skip < MAX_SKIPS_PER_ATTEMPT; skip += 1) {
      if (!(await numberIsTaken(candidate, store))) {
        free = true;
        break;
      }
      candidate += 1;
    }
    if (!free) {
      throw new OrderNumberAllocationError(
        "ORDER_NUMBER_UNAVAILABLE",
        "no free order number in range",
      );
    }

    const timestamp = now().toISOString();
    const writes = [
      {
        collection: ORDER_NUMBER_COLLECTION,
        id: ORDER_SEQUENCE_ID,
        ...(sequence ? { version: sequence.version } : { create: true }),
        data: { lastNumber: candidate, updatedAt: timestamp },
      },
      {
        collection: ORDER_NUMBER_COLLECTION,
        id: orderNumberIndexId(candidate),
        create: true,
        data: { orderId, orderNumber: candidate, createdAt: timestamp },
      },
      {
        collection: "Orders",
        id: orderId,
        version: order.version,
        merge: true,
        data: { "Order Number": candidate },
      },
    ];

    try {
      await store.commit(writes);
      return { orderNumber: candidate, allocated: true };
    } catch (error) {
      // The counter moved, the number was taken, or another request
      // numbered this order first: read again and decide there.
      if (error && error.code === "ORDER_WRITE_CONFLICT") continue;
      throw error;
    }
  }

  throw new OrderNumberAllocationError(
    "ORDER_NUMBER_CONFLICT",
    "order number allocation did not settle",
  );
}
