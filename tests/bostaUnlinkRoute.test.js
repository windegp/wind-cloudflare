// Tests for POST /api/admin/orders/[id]/bosta-unlink — the recovery path
// when a shipment was deleted or terminated on Bosta's side and the order
// has to be sendable again. The store, the permission check and the Bosta
// terminate call are mocked; the gates and the write run for real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
  }
  return { OrderStoreError, verifyAdminPermission: vi.fn(), get: vi.fn(), commit: vi.fn() };
});

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: mocks.OrderStoreError,
  serverOrderStore: { get: mocks.get, commit: mocks.commit },
}));

import { POST } from "@/app/api/admin/orders/[id]/bosta-unlink/route";

const { OrderStoreError } = mocks;
const STAFF_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

function makeOrder(overrides = {}) {
  return {
    id: "WIND-12345-AB",
    version: "2026-12-03T12:00:00Z",
    data: {
      Name: "WIND-12345-AB",
      data_source: "WIND_Web",
      bostaTrackingNumber: "48089608",
      bostaDeliveryId: "15LmfpKYp0YILntA3jbyd",
      bostaSubmittedAt: "2026-12-03 12:00:00",
      bostaSubmittedBy: "staff-0",
      bostaState: 20,
      bostaStateName: "Route Assigned",
      bostaStateUpdatedAt: 1689252908261,
      bostaStateEventKey: "48089608:20:1689252908261",
      "Fulfillment Status": "shipped",
      "Financial Status": "pending",
      "Payment Method": "cod",
      Total: 500,
      ...overrides,
    },
  };
}

function post(body, id = "WIND-12345-AB") {
  return POST(
    new Request(`https://windeg.com/api/admin/orders/${encodeURIComponent(id)}/bosta-unlink`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function bostaResponse(status) {
  return vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status });
}

beforeEach(() => {
  vi.stubEnv("BOSTA_API_KEY", "bosta-key");
  mocks.verifyAdminPermission.mockResolvedValue(STAFF_AUTH);
  mocks.get.mockReset();
  mocks.commit.mockReset();
  mocks.get.mockResolvedValue(makeOrder());
  mocks.commit.mockResolvedValue({});
  vi.stubGlobal("fetch", bostaResponse(200));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST bosta-unlink — gates", () => {
  it("refuses without the orders.edit permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "unauthorized", status: 401 });
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses a non-WIND order", async () => {
    mocks.get.mockResolvedValue(makeOrder({ data_source: "Shopify" }));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(403);
  });

  it("refuses an order with no shipment attached", async () => {
    mocks.get.mockResolvedValue(makeOrder({ bostaTrackingNumber: null, bostaDeliveryId: null }));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("order_has_no_shipment");
  });

  it("refuses while a send is still in progress", async () => {
    mocks.get.mockResolvedValue(makeOrder({ bostaSendLockedAtMs: Date.now() - 60_000 }));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_send_in_progress");
  });

  it("requires a reason", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ reason: "  " })).status).toBe(400);
    expect((await post({ reason: "abc" })).status).toBe(400);
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});

describe("POST bosta-unlink — what it writes", () => {
  it("clears the shipment fields, keeps the old numbers and records the reason", async () => {
    const res = await post({ reason: "الشحنة اتلغت من لوحة بوسطة" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.id).toBe("WIND-12345-AB");
    expect(write.version).toBe("2026-12-03T12:00:00Z");
    expect(write.data.bostaTrackingNumber).toBeNull();
    expect(write.data.bostaDeliveryId).toBeNull();
    expect(write.data.bostaSubmittedAt).toBeNull();
    expect(write.data.bostaState).toBeNull();
    expect(write.data.bostaStateEventKey).toBeNull();
    expect(write.data.bostaUnlinkedTrackingNumbers).toEqual(["48089608"]);
    expect(write.data.bostaUnlinkedDeliveryIds).toEqual(["15LmfpKYp0YILntA3jbyd"]);
    expect(write.data.bostaUnlinkedReferences).toEqual(["WIND-12345-AB"]);
    expect(write.data.bostaRetryCount).toBe(1);
    expect(write.data.bostaHistory).toHaveLength(1);
    expect(write.data.bostaHistory[0]).toMatchObject({
      action: "unlinked",
      by: "staff-1",
      reason: "الشحنة اتلغت من لوحة بوسطة",
      trackingNumber: "48089608",
    });
    expect(write.data).not.toHaveProperty("Financial Status");
    expect(write.data).not.toHaveProperty("Total");
  });

  it("keeps the stored Bosta area so the re-send reuses it", async () => {
    mocks.get.mockResolvedValue(makeOrder({ bostaAreaCityId: "0064Qb0OgcA", bostaAreaDistrictId: "d" }));
    await post({ reason: "الشحنة اتلغت" });
    const write = mocks.commit.mock.calls[0][0][0];
    expect(Object.keys(write.data).some((key) => key.startsWith("bostaArea"))).toBe(false);
  });

  it("puts a shipped order back to ready-to-ship", async () => {
    const res = await post({ reason: "الشحنة اتلغت" });
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data["Fulfillment Status"]).toBe("prepared");
    expect(typeof write.data.fulfillmentUpdatedAtMs).toBe("number");
    expect((await res.json()).order["Fulfillment Status"]).toBe("prepared");
  });

  it("never reopens a cancelled order", async () => {
    mocks.get.mockResolvedValue(makeOrder({ "Fulfillment Status": "cancelled" }));
    await post({ reason: "الشحنة اتلغت" });
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data).not.toHaveProperty("Fulfillment Status");
  });

  it("blocks unlinking a delivered shipment", async () => {
    mocks.get.mockResolvedValue(makeOrder({ bostaState: 45, bostaStateName: "Delivered" }));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("order_already_delivered");
    expect(body.message).toContain("اتسلّمت");
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("blocks unlinking a returned shipment", async () => {
    mocks.get.mockResolvedValue(makeOrder({ bostaState: 46, bostaStateName: "Returned to business" }));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_already_returned");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("blocks unlinking a lost or damaged shipment", async () => {
    for (const [state, name, code, message] of [
      [100, "Lost", "order_lost", "مفقودة"],
      [101, "Damaged", "order_damaged", "تالفة"],
    ]) {
      mocks.commit.mockClear();
      mocks.get.mockResolvedValue(makeOrder({ bostaState: state, bostaStateName: name }));
      const res = await post({ reason: "الشحنة اتلغت" });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.error).toBe(code);
      expect(body.message).toContain(message);
      expect(mocks.commit).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it("blocks by Fulfillment Status too, even when Bosta's state looks open", async () => {
    for (const [status, code] of [
      ["delivered", "order_already_delivered"],
      ["returned", "order_already_returned"],
    ]) {
      mocks.commit.mockClear();
      mocks.get.mockResolvedValue(makeOrder({ "Fulfillment Status": status, bostaState: 20 }));
      const res = await post({ reason: "الشحنة اتلغت" });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe(code);
      expect(mocks.commit).not.toHaveBeenCalled();
    }
  });

  it("counts each unlink so the next send uses R2, then R3", async () => {
    const res = await post({ reason: "الشحنة اتلغت" });
    expect((await res.json()).retryReference).toBe("WIND-12345-AB-R2");

    mocks.commit.mockClear();
    mocks.get.mockResolvedValue(
      makeOrder({
        bostaRetryCount: 1,
        bostaUnlinkedTrackingNumbers: ["11111111"],
        bostaUnlinkedReferences: ["WIND-12345-AB"],
      }),
    );
    const second = await post({ reason: "اتلغت تاني" });
    expect((await second.json()).retryReference).toBe("WIND-12345-AB-R3");
    expect(mocks.commit.mock.calls[0][0][0].data.bostaUnlinkedTrackingNumbers).toEqual([
      "11111111",
      "48089608",
    ]);
    expect(mocks.commit.mock.calls[0][0][0].data.bostaUnlinkedReferences).toEqual([
      "WIND-12345-AB",
      "WIND-12345-AB-R2",
    ]);
  });

  it("answers 409 when the order changed under it", async () => {
    mocks.commit.mockRejectedValue(new OrderStoreError("ORDER_WRITE_CONFLICT", 409));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(409);
  });
});

describe("POST bosta-unlink — the Bosta terminate call", () => {
  it("terminates on Bosta and records the outcome", async () => {
    const res = await post({ reason: "الشحنة اتلغت" });
    const body = await res.json();
    expect(body.terminate).toBe("terminated");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://app.bosta.co/api/v2/deliveries/business/48089608/terminate");
    expect(init.method).toBe("DELETE");
    expect(mocks.commit.mock.calls[0][0][0].data.bostaHistory[0].terminate).toBe("terminated");
  });

  it("treats a shipment Bosta already deleted as fine", async () => {
    vi.stubGlobal("fetch", bostaResponse(404));
    const res = await post({ reason: "الشحنة اتمسحت" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.terminate).toBe("not_found");
    expect(mocks.commit).toHaveBeenCalled();
  });

  it("still unlinks when Bosta rejects or fails the terminate", async () => {
    vi.stubGlobal("fetch", bostaResponse(500));
    const res = await post({ reason: "الشحنة اتلغت" });
    expect(res.status).toBe(200);
    expect((await res.json()).terminate).toBe("failed");
    expect(mocks.commit).toHaveBeenCalled();

    mocks.commit.mockClear();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const offline = await post({ reason: "الشحنة اتلغت" });
    expect(offline.status).toBe(200);
    expect((await offline.json()).terminate).toBe("failed");
    expect(mocks.commit).toHaveBeenCalled();
  });

  it("skips the Bosta call when the admin unticks it", async () => {
    const res = await post({ reason: "الشحنة اتلغت", terminate: false });
    expect((await res.json()).terminate).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.commit).toHaveBeenCalled();
  });

  it("skips the Bosta call when no API key is configured", async () => {
    vi.stubEnv("BOSTA_API_KEY", "");
    const res = await post({ reason: "الشحنة اتلغت" });
    expect((await res.json()).terminate).toBe("skipped_no_key");
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.commit).toHaveBeenCalled();
  });
});
