// Tests for POST /api/admin/orders/[id]/bosta-tracking — the manual
// recovery path used when Bosta created the shipment but the Firestore
// write failed. The store and the permission check are mocked; the
// gates and the write run for real. Nothing here calls Bosta.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
  }
  return {
    OrderStoreError,
    verifyAdminPermission: vi.fn(),
    get: vi.fn(),
    commit: vi.fn(),
  };
});

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: mocks.OrderStoreError,
  serverOrderStore: { get: mocks.get, commit: mocks.commit },
}));

import { POST } from "@/app/api/admin/orders/[id]/bosta-tracking/route";

const { OrderStoreError } = mocks;
const STAFF_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

function makeOrder(overrides = {}) {
  return {
    Name: "WIND-12345-AB",
    data_source: "WIND_Web",
    "Payment Method": "cod",
    "Financial Status": "pending",
    "Fulfillment Status": "prepared",
    Total: 500,
    ...overrides,
  };
}

function post(id, body = {}) {
  return POST(
    new Request(`https://windeg.com/api/admin/orders/${encodeURIComponent(id)}/bosta-tracking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: { id } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAdminPermission.mockResolvedValue(STAFF_AUTH);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("gates", () => {
  it("refuses unauthenticated and forbidden callers", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({ ok: false, reason: "missing_bearer_token", status: 401 });
    expect((await post("WIND-12345-AB", { trackingNumber: "12345678" })).status).toBe(401);

    mocks.verifyAdminPermission.mockResolvedValueOnce({ ok: false, reason: "forbidden_missing_permission", status: 403 });
    expect((await post("WIND-12345-AB", { trackingNumber: "12345678" })).status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing order", async () => {
    mocks.get.mockResolvedValueOnce(null);
    const res = await post("WIND-12345-AB", { trackingNumber: "12345678" });
    expect(res.status).toBe(404);
  });

  it("refuses non-WIND orders and orders already with a shipper", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder({ data_source: "Shopify" }), version: "v1" });
    expect((await post("WIND-12345-AB", { trackingNumber: "12345678" })).status).toBe(403);

    mocks.get.mockResolvedValueOnce({ data: makeOrder({ bostaTrackingNumber: "999" }), version: "v1" });
    const already = await post("WIND-12345-AB", { trackingNumber: "12345678" });
    expect(already.status).toBe(403);
    expect((await already.json()).error).toBe("order_already_with_shipper");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses an order that is not prepared or shipped", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder({ "Fulfillment Status": "unfulfilled" }), version: "v1" });
    const res = await post("WIND-12345-AB", { trackingNumber: "12345678" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_not_ready_to_ship");
  });

  it("refuses a tracking number that is not digits", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    const res = await post("WIND-12345-AB", { trackingNumber: "abc-123" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_bosta_tracking");
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});

describe("write", () => {
  it("stores the tracking number, clears the lock and flips to shipped", async () => {
    const order = makeOrder({ bostaSendLockedAtMs: 123, bostaSendLockAt: "2026-12-03 10:00:00" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: { ...order, bostaTrackingNumber: "12345678" }, version: "v2" });

    const res = await post("WIND-12345-AB", { trackingNumber: "12345678", deliveryId: "del-1" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.version).toBe("v1");
    expect(write.merge).toBe(true);
    expect(write.data.bostaTrackingNumber).toBe("12345678");
    expect(write.data.bostaDeliveryId).toBe("del-1");
    expect(write.data.bostaSendLockedAtMs).toBe(null);
    expect(write.data.bostaSubmittedBy).toBe("staff-1");
    expect(write.data["Fulfillment Status"]).toBe("shipped");
    expect(write.data.bostaHistory).toHaveLength(1);
    expect(write.data.bostaHistory[0]).toMatchObject({ manual: true, trackingNumber: "12345678" });
  });

  it("keeps the delivery id out of the write when it is not provided", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: makeOrder({ bostaTrackingNumber: "12345678" }), version: "v2" });
    const res = await post("WIND-12345-AB", { trackingNumber: "12345678" });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    expect("bostaDeliveryId" in write.data).toBe(false);
  });

  it("returns 409 when the order changed while the number was typed", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    mocks.commit.mockRejectedValueOnce(new OrderStoreError("ORDER_WRITE_CONFLICT", 409));
    const res = await post("WIND-12345-AB", { trackingNumber: "12345678" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_write_conflict");
  });
});
