// Tests for GET /api/admin/orders/[id] — staff order-detail read through
// the server (Phase 0 fix: the page used to read Firestore from the
// browser, which the live Rules allow for the owner only).
// firestoreAdminGet is mocked; decodeOrderFields runs for real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminGet: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: mocks.firestoreAdminGet,
}));

import { GET } from "@/app/api/admin/orders/[id]/route";

const ORDERS_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

const restDoc = (id, fields) => ({
  name: `projects/wind-reviews/databases/(default)/documents/Orders/${encodeURIComponent(id)}`,
  fields,
  updateTime: "2026-11-30T10:00:00.000Z",
});

const call = (id = "WIND-26881-25") =>
  GET(new Request(`https://windeg.com/api/admin/orders/${encodeURIComponent(id)}`, { method: "GET" }), {
    params: Promise.resolve({ id }),
  });

describe("GET /api/admin/orders/[id]", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset();
    mocks.firestoreAdminGet.mockReset();
    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    mocks.firestoreAdminGet.mockResolvedValue(
      restDoc("WIND-26881-25", {
        Name: { stringValue: "WIND-26881-25" },
        Total: { integerValue: "1650" },
        data_source: { stringValue: "WIND_Web" },
        lineItems: {
          arrayValue: {
            values: [
              {
                mapValue: {
                  fields: {
                    productId: { stringValue: "p1" },
                    price: { integerValue: "795" },
                    quantity: { integerValue: "2" },
                  },
                },
              },
            ],
          },
        },
      }),
    );
  });

  it("rejects unauthenticated requests (401) without reading", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({
      ok: false, reason: "missing_bearer_token", status: 401,
    });
    const res = await call();
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminGet).not.toHaveBeenCalled();
  });

  it("rejects a role without orders.view (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({
      ok: false, reason: "forbidden_missing_permission", status: 403,
    });
    const res = await call();
    expect(res.status).toBe(403);
    expect(mocks.firestoreAdminGet).not.toHaveBeenCalled();
  });

  it("returns the decoded order with id and _version", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.order).toMatchObject({
      id: "WIND-26881-25",
      Name: "WIND-26881-25",
      Total: 1650,
      data_source: "WIND_Web",
      _version: "2026-11-30T10:00:00.000Z",
    });
    expect(body.order.lineItems).toEqual([
      { productId: "p1", price: 795, quantity: 2 },
    ]);
    expect(mocks.firestoreAdminGet).toHaveBeenCalledWith("Orders", "WIND-26881-25");
  });

  it("prefixes a bare Shopify number with # for the document lookup", async () => {
    await call("12345");
    expect(mocks.firestoreAdminGet).toHaveBeenCalledWith("Orders", "#12345");
  });

  it("returns 404 when the document does not exist", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("order_not_found");
  });

  it("returns 500 order_read_failed when the store fails", async () => {
    mocks.firestoreAdminGet.mockRejectedValue(new Error("boom"));
    const res = await call();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("order_read_failed");
  });
});
