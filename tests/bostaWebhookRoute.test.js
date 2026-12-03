// Tests for POST /api/webhooks/bosta. The order store is mocked; the
// guards, the lookup order and the write decision run for real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
  }
  return { OrderStoreError, get: vi.fn(), query: vi.fn(), commit: vi.fn() };
});

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: mocks.OrderStoreError,
  serverOrderStore: { get: mocks.get, query: mocks.query, commit: mocks.commit },
}));

import { POST } from "@/app/api/webhooks/bosta/route";

const { OrderStoreError } = mocks;
const SECRET = "shared-secret-value";
const BOSTA_IP = "34.89.199.241";

function makeOrder(data = {}, version = "2026-12-03T12:00:00Z") {
  return {
    id: "WIND-12345-AB",
    version,
    data: {
      Name: "WIND-12345-AB",
      bostaTrackingNumber: "48089608",
      bostaDeliveryId: "15LmfpKYp0YILntA3jbyd",
      "Fulfillment Status": "shipped",
      "Financial Status": "pending",
      "Payment Method": "cod",
      Total: 500,
      ...data,
    },
  };
}

function payload(overrides = {}) {
  return {
    _id: "15LmfpKYp0YILntA3jbyd",
    trackingNumber: 48089608,
    state: 45,
    type: "SEND",
    timeStamp: 1689252908261,
    businessReference: "WIND-12345-AB",
    ...overrides,
  };
}

function post(body, { ip = BOSTA_IP, auth = SECRET, raw } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (ip !== null) headers["cf-connecting-ip"] = ip;
  if (auth !== null) headers.authorization = auth;
  return POST(
    new Request("https://windeg.com/api/webhooks/bosta", {
      method: "POST",
      headers,
      body: raw !== undefined ? raw : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("BOSTA_WEBHOOK_SECRET", SECRET);
  mocks.get.mockReset();
  mocks.query.mockReset();
  mocks.commit.mockReset();
  mocks.query.mockResolvedValue([]);
  mocks.get.mockResolvedValue(null);
  mocks.commit.mockResolvedValue({});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/webhooks/bosta — guards", () => {
  it("rejects an IP outside Bosta's allowlist", async () => {
    const res = await post(payload(), { ip: "1.2.3.4" });
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a request with no client IP at all", async () => {
    const res = await post(payload(), { ip: null });
    expect(res.status).toBe(403);
  });

  it("accepts Bosta's second published address", async () => {
    mocks.query.mockResolvedValue([makeOrder()]);
    const res = await post(payload(), { ip: "35.246.223.19" });
    expect(res.status).toBe(200);
  });

  it("rejects a wrong or missing secret", async () => {
    expect((await post(payload(), { auth: "nope" })).status).toBe(401);
    expect((await post(payload(), { auth: null })).status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses to run when the secret is not configured", async () => {
    vi.stubEnv("BOSTA_WEBHOOK_SECRET", "");
    const res = await post(payload());
    expect(res.status).toBe(500);
  });

  it("rejects malformed JSON and an event without a usable state", async () => {
    expect((await post(null, { raw: "{not json" })).status).toBe(400);
    expect((await post(payload({ state: undefined }))).status).toBe(400);
  });
});

describe("POST /api/webhooks/bosta — order lookup", () => {
  it("finds the order by tracking number and writes delivered", async () => {
    mocks.query.mockResolvedValue([makeOrder()]);
    const res = await post(payload());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.fulfillment).toBe("delivered");
    expect(mocks.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "bostaTrackingNumber", op: "EQUAL", value: "48089608" }],
      limit: 1,
    });
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.id).toBe("WIND-12345-AB");
    expect(write.version).toBe("2026-12-03T12:00:00Z");
    expect(write.data["Fulfillment Status"]).toBe("delivered");
    expect(write.data.bostaState).toBe(45);
    expect(write.data.bostaStateEventKey).toBe("48089608:45:1689252908261");
    expect(write.data).not.toHaveProperty("Financial Status");
    expect(write.data).not.toHaveProperty("Total");
  });

  it("falls back to the Bosta delivery id", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeOrder()]);
    const res = await post(payload());
    expect(res.status).toBe(200);
    expect(mocks.query.mock.calls[1][1].filters[0].field).toBe("bostaDeliveryId");
  });

  it("falls back to the business reference", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeOrder()]);
    const res = await post(payload());
    expect(res.status).toBe(200);
    expect(mocks.query.mock.calls[2][1].filters[0].field).toBe("Name");
  });

  it("answers 200 and writes nothing when no order matches", async () => {
    const res = await post(payload());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ignored).toBe("order_not_found");
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});

describe("POST /api/webhooks/bosta — idempotency and ordering", () => {
  it("ignores the same event twice", async () => {
    mocks.query.mockResolvedValue([
      makeOrder({ bostaStateEventKey: "48089608:45:1689252908261" }),
    ]);
    const res = await post(payload());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ignored).toBe("duplicate");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("ignores a late event for a shipment that was unlinked", async () => {
    mocks.query.mockResolvedValue([
      makeOrder({ bostaTrackingNumber: null, bostaUnlinkedTrackingNumbers: ["48089608"] }),
    ]);
    const res = await post(payload());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ignored).toBe("unlinked");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("ignores an older event", async () => {
    mocks.query.mockResolvedValue([makeOrder({ bostaStateUpdatedAt: 1689252908261 + 5000 })]);
    const res = await post(payload());
    const body = await res.json();
    expect(body.ignored).toBe("stale");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("stores a returned event on a delivered order without downgrading it", async () => {
    mocks.query.mockResolvedValue([
      makeOrder({ "Fulfillment Status": "delivered", bostaStateUpdatedAt: 1689252908261 }),
    ]);
    const res = await post(payload({ state: 46, timeStamp: 1689252908261 + 9000 }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.fulfillment).toBeNull();
    expect(body.storedOnly).toBe(true);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data.bostaState).toBe(46);
    expect(write.data).not.toHaveProperty("Fulfillment Status");
  });

  it("does not overwrite a manual change made after the event", async () => {
    mocks.query.mockResolvedValue([
      makeOrder({ fulfillmentUpdatedAtMs: 1689252908261 + 60000 }),
    ]);
    const res = await post(payload());
    const body = await res.json();
    expect(body.fulfillment).toBeNull();
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data).not.toHaveProperty("Fulfillment Status");
  });
});

describe("POST /api/webhooks/bosta — write failures", () => {
  it("retries once on a version conflict", async () => {
    mocks.query.mockResolvedValue([makeOrder()]);
    mocks.commit
      .mockRejectedValueOnce(new OrderStoreError("ORDER_WRITE_CONFLICT", 409))
      .mockResolvedValueOnce({});
    mocks.get.mockResolvedValue(makeOrder({}, "2026-12-03T12:05:00Z"));
    const res = await post(payload());
    expect(res.status).toBe(200);
    expect(mocks.commit).toHaveBeenCalledTimes(2);
    expect(mocks.commit.mock.calls[1][0][0].version).toBe("2026-12-03T12:05:00Z");
  });

  it("answers 503 when the write keeps conflicting, so Bosta retries", async () => {
    mocks.query.mockResolvedValue([makeOrder()]);
    mocks.commit.mockRejectedValue(new OrderStoreError("ORDER_WRITE_CONFLICT", 409));
    mocks.get.mockResolvedValue(makeOrder({}, "2026-12-03T12:05:00Z"));
    const res = await post(payload());
    expect(res.status).toBe(503);
  });
});
