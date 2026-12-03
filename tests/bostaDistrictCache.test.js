// Tests for the in-memory Bosta district cache: fresh/cache/stale paths,
// request sharing, and not letting a bad response wipe a good list.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOSTA_DISTRICTS_FRESH_MS,
  BOSTA_DISTRICTS_STALE_MAX_MS,
  BostaDistrictsUnavailable,
  getBostaDistricts,
  resetBostaDistrictCache,
} from "@/lib/bostaDistrictCache";

const row = (id, extra = {}) => ({
  zoneId: "z1",
  zoneName: "Zone",
  zoneOtherName: "منطقة",
  districtId: id,
  districtName: `D${id}`,
  districtOtherName: `ح${id}`,
  dropOffAvailability: true,
  ...extra,
});
const ok = (rows) => vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: rows }) });
const down = () => vi.fn().mockRejectedValue(new Error("down"));
const clock = (start = 1_000_000) => {
  let t = start;
  const now = () => t;
  now.advance = (ms) => {
    t += ms;
  };
  return now;
};

beforeEach(() => resetBostaDistrictCache());

describe("getBostaDistricts", () => {
  it("fetches once and serves the next calls from the cache", async () => {
    const fetchImpl = ok([row("a"), row("b", { dropOffAvailability: false })]);
    const now = clock();
    const first = await getBostaDistricts("C1", { fetchImpl, now });
    expect(first.source).toBe("fresh");
    expect(first.districts.map((d) => d.districtId)).toEqual(["a"]);
    now.advance(BOSTA_DISTRICTS_FRESH_MS - 1000);
    const second = await getBostaDistricts("C1", { fetchImpl, now });
    expect(second.source).toBe("cache");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps a separate cache per city", async () => {
    const fetchImpl = ok([row("a")]);
    await getBostaDistricts("C1", { fetchImpl });
    await getBostaDistricts("C2", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("refreshes after the fresh window", async () => {
    const now = clock();
    const fetchImpl = ok([row("a")]);
    await getBostaDistricts("C1", { fetchImpl, now });
    now.advance(BOSTA_DISTRICTS_FRESH_MS + 1);
    const again = await getBostaDistricts("C1", { fetchImpl, now });
    expect(again.source).toBe("fresh");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("serves the last good list as stale when Bosta is down", async () => {
    const now = clock();
    await getBostaDistricts("C1", { fetchImpl: ok([row("a")]), now });
    now.advance(BOSTA_DISTRICTS_FRESH_MS + 1);
    const res = await getBostaDistricts("C1", { fetchImpl: down(), now });
    expect(res.source).toBe("stale");
    expect(res.districts.map((d) => d.districtId)).toEqual(["a"]);
  });

  it("serves stale on a Bosta error status or a malformed body", async () => {
    const now = clock();
    await getBostaDistricts("C1", { fetchImpl: ok([row("a")]), now });
    now.advance(BOSTA_DISTRICTS_FRESH_MS + 1);
    const bad = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect((await getBostaDistricts("C1", { fetchImpl: bad, now })).source).toBe("stale");
    const junk = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ nope: 1 }) });
    expect((await getBostaDistricts("C1", { fetchImpl: junk, now })).source).toBe("stale");
  });

  it("does not let an empty Bosta answer wipe a good list", async () => {
    const now = clock();
    await getBostaDistricts("C1", { fetchImpl: ok([row("a")]), now });
    now.advance(BOSTA_DISTRICTS_FRESH_MS + 1);
    const res = await getBostaDistricts("C1", { fetchImpl: ok([]), now });
    expect(res.source).toBe("stale");
    expect(res.districts).toHaveLength(1);
  });

  it("gives up once the copy is older than the stale limit", async () => {
    const now = clock();
    await getBostaDistricts("C1", { fetchImpl: ok([row("a")]), now });
    now.advance(BOSTA_DISTRICTS_STALE_MAX_MS + 1);
    await expect(getBostaDistricts("C1", { fetchImpl: down(), now })).rejects.toBeInstanceOf(
      BostaDistrictsUnavailable,
    );
  });

  it("throws when Bosta is down and nothing was cached", async () => {
    await expect(getBostaDistricts("C1", { fetchImpl: down() })).rejects.toBeInstanceOf(
      BostaDistrictsUnavailable,
    );
  });

  it("returns an empty list uncached when Bosta really has none", async () => {
    const fetchImpl = ok([]);
    const res = await getBostaDistricts("C1", { fetchImpl });
    expect(res).toEqual({ districts: [], source: "fresh" });
    await getBostaDistricts("C1", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("shares one request between concurrent callers", async () => {
    const fetchImpl = ok([row("a")]);
    const [x, y] = await Promise.all([
      getBostaDistricts("C1", { fetchImpl }),
      getBostaDistricts("C1", { fetchImpl }),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(x.districts).toEqual(y.districts);
  });
});
