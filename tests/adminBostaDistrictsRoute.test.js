// Tests for GET /api/admin/bosta/districts — the zone/district picker feed.
// The Bosta lists endpoint is public; the route proxies it through the
// server so the admin UI never calls Bosta directly.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

import { GET } from "@/app/api/admin/bosta/districts/route";

const STAFF_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

function get(cityId) {
  return GET(
    new Request(`https://windeg.com/api/admin/bosta/districts?cityId=${cityId}`),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAdminPermission.mockResolvedValue(STAFF_AUTH);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/admin/bosta/districts", () => {
  it("returns dropoff districts mapped to picker rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            {
              zoneId: "z1",
              zoneName: "ElMaadi",
              zoneOtherName: "المعادي",
              districtId: "d1",
              districtName: "ElMaadi",
              districtOtherName: "المعادي",
              dropOffAvailability: true,
            },
            {
              zoneId: "z1",
              zoneName: "ElMaadi",
              zoneOtherName: "المعادي",
              districtId: "d2",
              districtName: "Zahraa",
              districtOtherName: "زهراء المعادي",
              dropOffAvailability: false,
            },
          ],
        }),
      }),
    );
    const res = await get("FceDyHXwpSYYF9zGW");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.cityId).toBe("FceDyHXwpSYYF9zGW");
    expect(body.districts).toEqual([
      {
        zoneId: "z1",
        zoneName: "ElMaadi",
        zoneOtherName: "المعادي",
        districtId: "d1",
        districtName: "ElMaadi",
        districtOtherName: "المعادي",
      },
    ]);
  });

  it("refuses unauthenticated callers and bad city ids", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "missing_bearer_token",
      status: 401,
    });
    expect((await get("FceDyHXwpSYYF9zGW")).status).toBe(401);

    const bad = await GET(
      new Request("https://windeg.com/api/admin/bosta/districts?cityId=%2E%2E%2Fetc"),
    );
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("invalid_city_id");
  });

  it("maps Bosta downtime to 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }),
    );
    expect((await get("FceDyHXwpSYYF9zGW")).status).toBe(502);

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect((await get("FceDyHXwpSYYF9zGW")).status).toBe(502);
  });
});
