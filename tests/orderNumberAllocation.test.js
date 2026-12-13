// Tests for src/lib/orderNumberAllocation.js — the shared order-number
// sequence. The store is an in-memory stand-in that honours the same
// preconditions the real commit does (create-only and version), so the
// conflict paths are exercised for real.
import { describe, expect, it } from "vitest";

import {
  FIRST_ORDER_NUMBER,
  ORDER_NUMBER_COLLECTION,
  ORDER_SEQUENCE_ID,
  allocateOrderNumber,
  orderNumberIndexId,
} from "@/lib/orderNumberAllocation";

const ORDER_ID = "WIND-1754400000000-ABCD";

function makeStore({
  lastNumber,
  order = { "Financial Status": "pending" },
  indexTaken = [],
  ordersWithNumbers = [],
  failCommits = 0,
} = {}) {
  const state = {
    sequence: lastNumber === undefined ? null : { lastNumber },
    order: order ? { ...order } : null,
    orderVersion: 1,
    index: new Set(indexTaken),
    numbers: new Map(ordersWithNumbers),
    commits: [],
    pendingFailures: failCommits,
  };

  const conflict = () => {
    const error = new Error("conflict");
    error.code = "ORDER_WRITE_CONFLICT";
    return error;
  };

  return {
    state,
    async get(collection, id) {
      if (collection === ORDER_NUMBER_COLLECTION && id === ORDER_SEQUENCE_ID) {
        return state.sequence
          ? { data: { lastNumber: state.sequence.lastNumber }, version: `seq-${state.sequence.lastNumber}` }
          : null;
      }
      if (collection === ORDER_NUMBER_COLLECTION && state.index.has(id)) {
        return { data: { orderNumber: Number(id.replace("order_number_", "")) }, version: "idx" };
      }
      if (collection === "Orders" && id === ORDER_ID) {
        return state.order
          ? { data: { ...state.order }, version: `order-${state.orderVersion}` }
          : null;
      }
      return null;
    },
    async query(collection, { filters } = {}) {
      const wanted = filters?.[0]?.value;
      const owner = state.numbers.get(wanted);
      return owner ? [{ id: owner, data: { "Order Number": wanted } }] : [];
    },
    async commit(writes) {
      state.commits.push(writes);
      if (state.pendingFailures > 0) {
        state.pendingFailures -= 1;
        throw conflict();
      }
      for (const write of writes) {
        if (write.collection === ORDER_NUMBER_COLLECTION && write.id === ORDER_SEQUENCE_ID) {
          if (write.create && state.sequence) throw conflict();
          if (write.version && `seq-${state.sequence.lastNumber}` !== write.version) throw conflict();
        }
        if (write.collection === ORDER_NUMBER_COLLECTION && write.id.startsWith("order_number_")) {
          if (write.create && state.index.has(write.id)) throw conflict();
        }
        if (write.collection === "Orders") {
          if (write.version && `order-${state.orderVersion}` !== write.version) throw conflict();
        }
      }
      for (const write of writes) {
        if (write.collection === ORDER_NUMBER_COLLECTION && write.id === ORDER_SEQUENCE_ID) {
          state.sequence = { lastNumber: write.data.lastNumber };
        } else if (write.collection === ORDER_NUMBER_COLLECTION) {
          state.index.add(write.id);
        } else if (write.collection === "Orders") {
          state.order = { ...state.order, ...write.data };
          state.orderVersion += 1;
        }
      }
    },
  };
}

describe("allocateOrderNumber", () => {
  it("does not allocate a sequence number to a marked test order", async () => {
    const store = makeStore({ lastNumber: 1855, order: { isTest: true } });
    expect(await allocateOrderNumber(ORDER_ID, { store })).toEqual({ orderNumber: null, allocated: false });
    expect(store.state.sequence.lastNumber).toBe(1855);
    expect(store.state.commits).toEqual([]);
  });

  it("starts at 1851 when the counter document does not exist yet", async () => {
    const store = makeStore();
    const result = await allocateOrderNumber(ORDER_ID, { store });
    expect(result).toEqual({ orderNumber: FIRST_ORDER_NUMBER, allocated: true });
    expect(store.state.sequence.lastNumber).toBe(FIRST_ORDER_NUMBER);
    expect(store.state.index.has(orderNumberIndexId(FIRST_ORDER_NUMBER))).toBe(true);
    expect(store.state.order["Order Number"]).toBe(FIRST_ORDER_NUMBER);
  });

  it("never goes below 1851, whatever the stored counter says", async () => {
    const store = makeStore({ lastNumber: 850 });
    const result = await allocateOrderNumber(ORDER_ID, { store });
    expect(result.orderNumber).toBe(1851);
    expect(store.state.sequence.lastNumber).toBe(1851);
  });

  it("continues from a stored counter that is already above the floor", async () => {
    const store = makeStore({ lastNumber: 2000 });
    const result = await allocateOrderNumber(ORDER_ID, { store });
    expect(result.orderNumber).toBe(2001);
  });

  it("returns the stored number and writes nothing when the order already has one", async () => {
    const store = makeStore({ lastNumber: 1900, order: { "Order Number": 1875 } });
    const result = await allocateOrderNumber(ORDER_ID, { store });
    expect(result).toEqual({ orderNumber: 1875, allocated: false });
    expect(store.state.commits).toHaveLength(0);
    expect(store.state.sequence.lastNumber).toBe(1900);
  });

  it("a retry returns the same number without a second increment", async () => {
    const store = makeStore();
    const first = await allocateOrderNumber(ORDER_ID, { store });
    const second = await allocateOrderNumber(ORDER_ID, { store });
    expect(first.orderNumber).toBe(1851);
    expect(second).toEqual({ orderNumber: 1851, allocated: false });
    expect(store.state.commits).toHaveLength(1);
    expect(store.state.sequence.lastNumber).toBe(1851);
  });

  it("two concurrent allocations settle on the same number", async () => {
    const store = makeStore({ failCommits: 1 });
    const [a, b] = await Promise.all([
      allocateOrderNumber(ORDER_ID, { store }),
      allocateOrderNumber(ORDER_ID, { store }),
    ]);
    expect(a.orderNumber).toBe(1851);
    expect(b.orderNumber).toBe(1851);
    expect(store.state.sequence.lastNumber).toBe(1851);
    expect(store.state.order["Order Number"]).toBe(1851);
  });

  it("skips a number whose index document already exists", async () => {
    const store = makeStore({ indexTaken: [orderNumberIndexId(1851)] });
    const result = await allocateOrderNumber(ORDER_ID, { store });
    expect(result.orderNumber).toBe(1852);
    expect(store.state.sequence.lastNumber).toBe(1852);
  });

  it("skips a number an order already carries without an index document", async () => {
    const store = makeStore({ ordersWithNumbers: [[1851, "WIND-IMPORTED-1"]] });
    const result = await allocateOrderNumber(ORDER_ID, { store });
    expect(result.orderNumber).toBe(1852);
  });

  it("refuses an order that does not exist", async () => {
    const store = makeStore({ order: null });
    await expect(allocateOrderNumber(ORDER_ID, { store })).rejects.toMatchObject({
      code: "ORDER_NOT_FOUND",
    });
    expect(store.state.commits).toHaveLength(0);
  });

  it("surfaces a non-conflict store failure instead of burning a number", async () => {
    const store = makeStore();
    store.commit = async () => {
      const error = new Error("boom");
      error.code = "ORDER_STORE_UNAVAILABLE";
      throw error;
    };
    await expect(allocateOrderNumber(ORDER_ID, { store })).rejects.toMatchObject({
      code: "ORDER_STORE_UNAVAILABLE",
    });
  });
});
