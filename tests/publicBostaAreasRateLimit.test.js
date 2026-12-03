// The public area feed is rate limited per IP: a flood of calls must not turn
// into a flood of Bosta calls from our own workers.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ enforceRateLimit: vi.fn() }));

vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: mocks.enforceRateLimit }));

import { resetBostaDistrictCache } from "@/lib/bostaDistrictCache";
import { GET } from "@/app/api/bosta/areas/route";

const CAIRO = "FceDyHXwpSYYF9zGW";

function get(query = `?cityId=${CAIRO}`) {
  return GET(new Request(`https://windeg.com/api/bosta/areas${query}`));
}

const ROWS = [
  {
    zoneId: "z1",
    zoneName: "Dokki",
    zoneOtherName: "الدقي",
    districtId: "d1",
    districtName: "Dokki",
    districtOtherName: "الدقي",
    dropOffAvailability: true,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  resetBostaDistrictCache();
  mocks.enforceRateLimit.mockResolvedValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: ROWS }) }),
  );
});

describe("GET /api/bosta/areas — rate limit", () => {
  it("counts calls under the area-suggestion limit, not the generic one", async () => {
    await get();
    expect(mocks.enforceRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.enforceRateLimit.mock.calls[0][1]).toBe("BOSTA_AREAS");
  });

  it("answers 429 and never calls Bosta once the limit is hit", async () => {
    mocks.enforceRateLimit.mockResolvedValue(
      new Response(JSON.stringify({ error: "Rate limit exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "42" },
      }),
    );
    const res = await get();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("limits before validating the city id, so junk ids cost nothing", async () => {
    mocks.enforceRateLimit.mockResolvedValue(new Response("{}", { status: 429 }));
    const res = await get("?cityId=not-a-city");
    expect(res.status).toBe(429);
    expect(mocks.enforceRateLimit).toHaveBeenCalledTimes(1);
  });

  it("serves the list when the limiter allows the call", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.areas).toEqual([{ name: "الدقي", zone: "" }]);
  });
});
