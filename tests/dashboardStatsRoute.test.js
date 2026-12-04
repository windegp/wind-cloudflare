import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  storeGetData: vi.fn(async () => null),
  storeQuery: vi.fn(async () => []),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: { getData: mocks.storeGetData, query: mocks.storeQuery },
}));

import { GET } from "@/app/api/admin/dashboard-stats/route";

const call = (headers = {}) =>
  GET(new Request("https://windeg.com/api/admin/dashboard-stats?period=today", { headers }));

describe("GET /api/admin/dashboard-stats", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset();
    mocks.storeGetData.mockClear();
    mocks.storeQuery.mockClear();
  });

  it("rejects requests with no token (401, no data read)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "missing_bearer_token", status: 401 });
    const res = await call();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(mocks.storeGetData).not.toHaveBeenCalled();
    expect(mocks.storeQuery).not.toHaveBeenCalled();
  });

  it("rejects an invalid token (401, no data read)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "firebase_lookup_failed_400_INVALID_ID_TOKEN", status: 401 });
    const res = await call({ authorization: "Bearer garbage" });
    expect(res.status).toBe(401);
    expect(mocks.storeGetData).not.toHaveBeenCalled();
  });

  it("rejects a signed-in user who is not staff (403, no data read)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "not_staff", status: 403 });
    const res = await call({ authorization: "Bearer some-user-token" });
    expect(res.status).toBe(403);
    expect(mocks.storeGetData).not.toHaveBeenCalled();
  });

  it("serves stats to the real admin (200)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: true, role: "owner", status: 200 });
    const res = await call({ authorization: "Bearer admin-token" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.period).toBe("today");
  });

  it("keeps test orders out of the order count, sales and conversion", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: true, role: "owner", status: 200 });
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    mocks.storeQuery.mockImplementation(async (collection) => {
      if (collection !== "Orders") return [];
      return [
        { id: "o1", data: { Name: "#1040", "Created at": `${day} 10:00:00`, "Financial Status": "pending", Total: 1000 } },
        { id: "o2", data: { Name: "#1041", "Created at": `${day} 11:00:00`, "Financial Status": "pending", Total: 250, isTest: true } },
      ];
    });
    const res = await call({ authorization: "Bearer admin-token" });
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.orders).toBe(1);
    expect(body.data.completedOrders).toBe(1);
    expect(body.data.sales).toBe(1000);
  });
});
