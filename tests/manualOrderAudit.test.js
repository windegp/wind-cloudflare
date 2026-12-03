// Tests for the manual-order audit write: the order keeps a record of which
// staff member created it. Additive fields on the Orders document only.
import { describe, expect, it, vi } from "vitest";

import {
  MANUAL_ORDER_AUDIT_SOURCE,
  manualOrderAuditFields,
  recordManualOrderCreator,
} from "@/lib/manualOrderAudit";

const ORDER_ID = "WIND-550e8400-e29b-41d4-a716-446655440000";

function fakeStore({ data = { Name: ORDER_ID, "Order Number": 1005 }, version = 7, getThrows = false, commitThrows = null } = {}) {
  return {
    get: vi.fn(async () => {
      if (getThrows) throw new Error("firestore down");
      if (!data) return null;
      return { data, version };
    }),
    commit: vi.fn(async () => {
      if (commitThrows) throw commitThrows;
      return { ok: true };
    }),
  };
}

describe("manualOrderAuditFields", () => {
  it("writes the staff id, role, time and source", () => {
    expect(manualOrderAuditFields({ uid: "staff-1", role: "orders", at: "2026-12-03 21:50:00" })).toEqual({
      manualOrderCreatedBy: "staff-1",
      manualOrderCreatedByRole: "orders",
      manualOrderCreatedAt: "2026-12-03 21:50:00",
      manualOrderSource: MANUAL_ORDER_AUDIT_SOURCE,
    });
  });

  it("keeps the role empty when the caller has none", () => {
    expect(manualOrderAuditFields({ uid: "staff-1", role: "", at: "t" }).manualOrderCreatedByRole).toBe(null);
  });
});

describe("recordManualOrderCreator", () => {
  it("merges the audit fields onto the order with the version precondition", async () => {
    const store = fakeStore();
    const result = await recordManualOrderCreator(
      { orderId: ORDER_ID, uid: "staff-1", role: "orders", now: () => "2026-12-03 21:50:00" },
      { store },
    );
    expect(result).toEqual({ recorded: true, existing: false, sameStaff: true });
    expect(store.commit).toHaveBeenCalledTimes(1);
    const [writes] = store.commit.mock.calls[0];
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      collection: "Orders",
      id: ORDER_ID,
      version: 7,
      merge: true,
      data: {
        manualOrderCreatedBy: "staff-1",
        manualOrderCreatedByRole: "orders",
        manualOrderCreatedAt: "2026-12-03 21:50:00",
        manualOrderSource: MANUAL_ORDER_AUDIT_SOURCE,
      },
    });
    // الأثر إضافي: مفيش أي كتابة على مستند تاني
    expect(writes[0].create).toBeUndefined();
  });

  it("keeps the first record when the order already has one", async () => {
    const store = fakeStore({ data: { manualOrderCreatedBy: "staff-1" } });
    const result = await recordManualOrderCreator({ orderId: ORDER_ID, uid: "staff-2" }, { store });
    expect(result).toEqual({ recorded: true, existing: true, sameStaff: false });
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("recognises the same staff member retrying", async () => {
    const store = fakeStore({ data: { manualOrderCreatedBy: "staff-1" } });
    const result = await recordManualOrderCreator({ orderId: ORDER_ID, uid: "staff-1" }, { store });
    expect(result).toEqual({ recorded: true, existing: true, sameStaff: true });
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("never throws when the read fails", async () => {
    const store = fakeStore({ getThrows: true });
    await expect(recordManualOrderCreator({ orderId: ORDER_ID, uid: "staff-1" }, { store })).resolves.toEqual({
      recorded: false,
      reason: "read_failed",
    });
  });

  it("never throws when the write fails", async () => {
    const store = fakeStore({ commitThrows: Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" }) });
    await expect(recordManualOrderCreator({ orderId: ORDER_ID, uid: "staff-1" }, { store })).resolves.toEqual({
      recorded: false,
      reason: "ORDER_WRITE_CONFLICT",
    });
  });

  it("reports an order that does not exist", async () => {
    const store = fakeStore({ data: null });
    await expect(recordManualOrderCreator({ orderId: ORDER_ID, uid: "staff-1" }, { store })).resolves.toEqual({
      recorded: false,
      reason: "order_not_found",
    });
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("needs both an order id and a staff id", async () => {
    const store = fakeStore();
    await expect(recordManualOrderCreator({ orderId: "", uid: "staff-1" }, { store })).resolves.toEqual({
      recorded: false,
      reason: "missing_identity",
    });
    await expect(recordManualOrderCreator({ orderId: ORDER_ID, uid: "" }, { store })).resolves.toEqual({
      recorded: false,
      reason: "missing_identity",
    });
    expect(store.get).not.toHaveBeenCalled();
  });
});
