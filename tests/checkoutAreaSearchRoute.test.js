// Tests for the public GET /api/bosta/area-search — the feed behind the
// checkout city field. It is customer-facing, so it must be rate limited,
// read only, and free of Bosta ids.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getAreaDirectory: vi.fn(),
}));

vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: mocks.enforceRateLimit }));

vi.mock("@/lib/bostaAreaDirectory", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getAreaDirectory: mocks.getAreaDirectory };
});

import { GET } from "@/app/api/bosta/area-search/route";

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
  return GET(new Request(`https://windeg.com/api/bosta/area-search${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.getAreaDirectory.mockResolvedValue(ENTRIES);
});

describe("GET /api/bosta/area-search", () => {
  it("answers without a session — the customer is filling their address", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.areas).toHaveLength(2);
  });

  it("returns the area, its zone and its governorate only", async () => {
    const body = await (await get()).json();
    expect(Object.keys(body.areas[0]).sort()).toEqual(["governorate", "name", "zone"]);
    expect(body.areas[0]).toEqual({ name: "سموحة", zone: "سموحة", governorate: "الإسكندرية" });
  });

  it("never leaks Bosta ids to the browser", async () => {
    const raw = JSON.stringify(await (await get()).json());
    expect(raw).not.toContain("Jrb6X6ucjiYgMP4T7");
    expect(raw).not.toContain("districtId");
    expect(raw).not.toContain("zoneId");
    expect(raw).not.toContain("cityId");
  });

  it("counts calls under the Bosta area limit and stops on 429", async () => {
    await get();
    expect(mocks.enforceRateLimit.mock.calls[0][1]).toBe("BOSTA_AREAS");

    mocks.getAreaDirectory.mockClear();
    mocks.enforceRateLimit.mockResolvedValue(
      new Response(JSON.stringify({ error: "Rate limit exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "30" },
      }),
    );
    expect((await get()).status).toBe(429);
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("answers an empty list under two characters without touching Bosta", async () => {
    const res = await get("?q=%D8%B3");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.areas).toEqual([]);
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("keeps the customer list short", async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      name: `سموحة${index}`,
      zone: "سموحة",
      governorate: "الإسكندرية",
      cityId: "c",
      zoneId: "z",
      districtId: `d${index}`,
    }));
    mocks.getAreaDirectory.mockResolvedValue(many);
    const body = await (await get("?q=%D8%B3%D9%85%D9%88%D8%AD%D8%A9&limit=500")).json();
    expect(body.areas).toHaveLength(10);
    expect(body.total).toBe(40);
    expect(body.truncated).toBe(true);
  });

  it("never caches the response in a shared cache", async () => {
    expect((await get()).headers.get("Cache-Control")).toBe("no-store, private");
  });

  it("maps Bosta downtime to a 502 the field can ignore", async () => {
    mocks.getAreaDirectory.mockRejectedValue(new Error("bosta down"));
    const res = await get();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("bosta_unavailable");
  });
});

describe("fallback when the typed text matches nothing", () => {
  const cairo = {
    name: "المعادي",
    zone: "المعادي",
    governorate: "القاهرة",
    cityId: "FceDyHXwpSYYF9zGW",
    zoneId: "z",
    districtId: "d",
  };

  beforeEach(() => {
    mocks.getAreaDirectory.mockResolvedValue([...ENTRIES, cairo]);
  });

  it("lists the current governorate's areas instead of an empty panel", async () => {
    const body = await (
      await get("?q=Nowhereville&governorate=%D8%A7%D9%84%D9%82%D8%A7%D9%87%D8%B1%D8%A9")
    ).json();
    expect(body.source).toBe("governorate");
    expect(body.areas.map((area) => area.name)).toEqual(["سموحة", "المعادي"]);
    expect(body.areas.every((area) => area.governorate === "القاهرة")).toBe(true);
  });

  it("keeps the query results when the text does match", async () => {
    const body = await (
      await get("?q=%D8%B3%D9%85%D9%88%D8%AD%D8%A9&governorate=%D8%A7%D9%84%D9%82%D8%A7%D9%87%D8%B1%D8%A9")
    ).json();
    expect(body.source).toBe("query");
    expect(body.areas).toHaveLength(2);
  });

  it("returns nothing for a one-letter query with no governorate, without calling Bosta", async () => {
    mocks.getAreaDirectory.mockClear();
    const body = await (await get("?q=%D8%B3")).json();
    expect(body.areas).toEqual([]);
    expect(body.source).toBe("none");
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });
});
