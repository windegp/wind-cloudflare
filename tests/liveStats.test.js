import { describe, it, expect } from "vitest";
import {
  activeVisitors,
  funnelCounts,
  funnelHeights,
  groupByLocation,
  visitorDots,
  newVsReturning,
  percentChange,
  ageLabel,
  orderDots,
  locationLabel,
  cityNameAr,
  projectOrtho,
  GOVERNORATE_COORDS,
} from "../src/lib/liveStats";

const NOW = 1_800_000_000_000;
const VID_A = "a".repeat(32);
const VID_B = "b".repeat(32);

const s = (over = {}) => ({
  path: "/",
  status: "browsing",
  cartValue: 0,
  itemsCount: 0,
  device: "Mobile",
  lastActive: NOW - 5000,
  ...over,
});

describe("activeVisitors", () => {
  it("keeps sessions inside 90 s and drops older ones", () => {
    const v = activeVisitors(
      { a: s({ lastActive: NOW - 89_000 }), b: s({ lastActive: NOW - 90_000 }), c: s({ lastActive: NOW - 5 * 60_000 }) },
      NOW,
    );
    expect(v.map(x => x.id)).toEqual(["a"]);
  });

  it("does not count a session that has no usable timestamp", () => {
    expect(activeVisitors({ a: s({ lastActive: undefined }) }, NOW)).toEqual([]);
  });

  it("falls back to the client timestamp", () => {
    const v = activeVisitors({ a: { path: "/x", lastActiveClient: NOW - 1000 } }, NOW);
    expect(v).toHaveLength(1);
    expect(v[0].ageSec).toBe(1);
  });

  it("collapses tabs of the same browser into one visitor, newest tab wins", () => {
    const v = activeVisitors(
      {
        t1: s({ vid: VID_A, path: "/old", lastActive: NOW - 40_000 }),
        t2: s({ vid: VID_A, path: "/new", lastActive: NOW - 3_000 }),
        t3: s({ vid: VID_B }),
        t4: s(),
        t5: s(),
      },
      NOW,
    );
    expect(v).toHaveLength(4);
    expect(v.find(x => x.vid === VID_A).path).toBe("/new");
  });

  it("ignores a malformed vid and treats it as an anonymous session", () => {
    const v = activeVisitors({ a: s({ vid: "nope" }), b: s({ vid: "nope" }) }, NOW);
    expect(v).toHaveLength(2);
  });

  it("sorts newest first and sanitises fields", () => {
    const v = activeVisitors(
      {
        a: s({ lastActive: NOW - 30_000, status: "weird", country: "eg", cartValue: "x" }),
        b: s({ lastActive: NOW - 2_000 }),
      },
      NOW,
    );
    expect(v[0].id).toBe("b");
    expect(v[1].status).toBe("browsing");
    expect(v[1].country).toBe("EG");
    expect(v[1].cartValue).toBe(0);
  });

  it("handles empty or invalid input", () => {
    expect(activeVisitors(null, NOW)).toEqual([]);
    expect(activeVisitors({}, NOW)).toEqual([]);
    expect(activeVisitors({ a: null, b: "x" }, NOW)).toEqual([]);
  });

  it("reads coordinates only when present", () => {
    const v = activeVisitors({ a: s({ lat: 30.0, lon: 31.2 }), b: s() }, NOW);
    expect(visitorDots(v)).toEqual([{ lat: 30, lon: 31.2 }]);
  });
});

describe("funnel", () => {
  it("is cumulative: purchased are also in checkout and carts", () => {
    const list = [
      { status: "active_cart" }, { status: "active_cart" },
      { status: "checkout" },
      { status: "purchased" },
      { status: "browsing" },
    ];
    expect(funnelCounts(list)).toEqual({ carts: 4, checkout: 2, purchased: 1 });
  });

  it("heights are relative to carts and zero when there are no carts", () => {
    expect(funnelHeights({ carts: 8, checkout: 2, purchased: 2 })).toEqual({ carts: 1, checkout: 0.25, purchased: 0.25 });
    expect(funnelHeights({ carts: 0, checkout: 0, purchased: 0 })).toEqual({ carts: 0, checkout: 0, purchased: 0 });
  });
});

describe("location", () => {
  it("labels Egyptian cities in Arabic and falls back to the raw city", () => {
    expect(cityNameAr("Cairo")).toBe("القاهرة");
    expect(cityNameAr("Some Town")).toBe("Some Town");
    expect(locationLabel({ country: "EG", city: "Giza" })).toMatch(/الجيزة/);
    expect(locationLabel({ country: "", city: "x" })).toBe("");
  });

  it("groups, ranks and counts unknown separately", () => {
    const g = groupByLocation([
      { country: "EG", city: "Cairo" }, { country: "EG", city: "Cairo" }, { country: "EG", city: "Giza" },
      { country: "", city: "" },
    ]);
    expect(g.unknown).toBe(1);
    expect(g.rows[0].count).toBe(2);
    expect(g.rows[0].ratio).toBe(1);
    expect(g.rows[1].ratio).toBe(0.5);
  });

  it("returns no rows for no visitors", () => {
    expect(groupByLocation([])).toEqual({ rows: [], unknown: 0 });
  });
});

describe("new vs returning", () => {
  it("never guesses when there is no flagged data", () => {
    expect(newVsReturning({ count: 100 }).known).toBe(0);
    expect(newVsReturning(undefined).newRatio).toBe(0);
  });
  it("computes shares from flagged visits only", () => {
    const r = newVsReturning({ count: 300, newVisitors: 75, returningVisitors: 25 });
    expect(r.known).toBe(100);
    expect(r.newRatio).toBe(0.75);
    expect(r.returningRatio).toBe(0.25);
  });
});

describe("misc", () => {
  it("percentChange needs a baseline", () => {
    expect(percentChange(10, 0)).toBeNull();
    expect(percentChange(15, 10)).toBe(50);
  });
  it("ageLabel", () => {
    expect(ageLabel(22)).toBe("منذ 22 ث");
    expect(ageLabel(125)).toBe("منذ 2 د");
  });
  it("orderDots places known governorates and counts the rest as unplaced", () => {
    const o = orderDots(["القاهرة", "القاهرة", "الجيزة", "", "Unknown"]);
    expect(o.unplaced).toBe(2);
    expect(o.dots.find(d => d.name === "القاهرة").count).toBe(2);
    expect(Object.keys(GOVERNORATE_COORDS)).toHaveLength(27);
  });
  it("orthographic projection hides the far side", () => {
    expect(projectOrtho(30, 31, 22, 30)).not.toBeNull();
    expect(projectOrtho(-30, -150, 22, 30)).toBeNull();
    const c = projectOrtho(22, 30, 22, 30);
    expect(Math.abs(c.x)).toBeLessThan(1e-9);
    expect(Math.abs(c.y)).toBeLessThan(1e-9);
  });
});
