// Tests for GET /api/admin/bosta/area-search — the feed behind the manual
// order city field. It searches every governorate, so the route must be
// admin-only, rate limited, and read-only.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  enforceRateLimit: vi.fn(),
  getAreaDirectory: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: mocks.enforceRateLimit }));

vi.mock("@/lib/bostaAreaDirectory", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getAreaDirectory: mocks.getAreaDirectory };
});

import { GET } from "@/app/api/admin/bosta/area-search/route";

const STAFF_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

const ENTRIES = [
  {
    name: "سموحة",
    zone: "سموحة",
    governorate: "الإسكندرية",
    cityId: "Jrb6X6ucjiYgMP4T7",
    zoneId: "z1",
    districtId: "d1",
  },
  {
    name: "سموحة",
    zone: "سموحة",
    governorate: "القاهرة",
    cityId: "FceDyHXwpSYYF9zGW",
    zoneId: "z2",
    districtId: "d2",
  },
];

function get(query = "?q=%D8%B3%D9%85%D9%88%D8%AD%D8%A9") {
  return GET(new Request(`https://windeg.com/api/admin/bosta/area-search${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAdminPermission.mockResolvedValue(STAFF_AUTH);
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.getAreaDirectory.mockResolvedValue(ENTRIES);
});

describe("GET /api/admin/bosta/area-search", () => {
  it("returns every matching area with its governorate", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.count).toBe(2);
    expect(body.areas.map((area) => area.governorate)).toEqual(["الإسكندرية", "القاهرة"]);
    expect(body.areas[0]).toMatchObject({ name: "سموحة", districtId: "d1" });
  });

  it("checks the orders permission and refuses anonymous callers", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "missing_bearer_token",
      status: 401,
    });
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).success).toBe(false);
    expect(mocks.verifyAdminPermission).toHaveBeenCalledWith(expect.anything(), "orders.view");
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("answers 403 when the staff member may not see orders", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "forbidden",
      status: 403,
    });
    expect((await get()).status).toBe(403);
  });

  it("answers an empty list under two characters without touching Bosta", async () => {
    const res = await get("?q=%D8%B3");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.areas).toEqual([]);
    expect(body.count).toBe(0);
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("rate limits before building the directory", async () => {
    mocks.enforceRateLimit.mockResolvedValue(
      new Response(JSON.stringify({ error: "Rate limit exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "30" },
      }),
    );
    const res = await get();
    expect(res.status).toBe(429);
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("caps the limit at the directory maximum", async () => {
    const many = Array.from({ length: 45 }, (_, index) => ({
      name: `سموحة${index}`,
      zone: "سموحة",
      governorate: "الإسكندرية",
      cityId: "Jrb6X6ucjiYgMP4T7",
      zoneId: "z",
      districtId: `d${index}`,
    }));
    mocks.getAreaDirectory.mockResolvedValue(many);
    const body = await (await get("?q=%D8%B3%D9%85%D9%88%D8%AD%D8%A9&limit=500")).json();
    expect(body.areas).toHaveLength(30);
    expect(body.total).toBe(45);
    expect(body.truncated).toBe(true);
  });

  it("never caches the response in a shared cache", async () => {
    const res = await get();
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
  });

  it("maps Bosta downtime to a 502 the UI can ignore", async () => {
    mocks.getAreaDirectory.mockRejectedValue(new Error("bosta down"));
    const res = await get();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("bosta_unavailable");
  });

  it("trims the query so a trailing space still matches", async () => {
    const body = await (await get("?q=%20%D8%B3%D9%85%D9%88%D8%AD%D8%A9%20")).json();
    expect(body.query).toBe("سموحة");
    expect(body.count).toBe(2);
  });
});
