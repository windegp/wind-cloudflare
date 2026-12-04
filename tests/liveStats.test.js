import { describe, it, expect } from "vitest";
import {
  activeVisitors,
  funnelCounts,
  funnelHeights,
  groupByLocation,
  visitorDots,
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

import { classifyCustomers, isCountedOrder, normalizePhone, phoneVariants, normalizeEmail } from "../src/lib/liveStats";

describe("customer new vs returning (by orders)", () => {
  const o = (name, email, phone, ms) => ({ name, email, phone, ms });

  it("normalizes phones and emails", () => {
    expect(normalizePhone("+20 100 123 4567")).toBe("1001234567");
    expect(normalizePhone("01001234567")).toBe("1001234567");
    expect(normalizePhone("12")).toBe("");
    expect(phoneVariants("1001234567")).toContain("01001234567");
    expect(normalizeEmail(" A@B.com ")).toBe("a@b.com");
    expect(normalizeEmail("nope")).toBe("");
  });

  it("counts only real orders", () => {
    expect(isCountedOrder({ "Financial Status": "pending", Name: "W-1" })).toBe(true);
    expect(isCountedOrder({ "Financial Status": "abandoned" })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "pending_payment" })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "deleted" })).toBe(false);
    expect(isCountedOrder({ Name: "DRAFT-1" })).toBe(false);
  });

  it("new only if both phone and email are unseen; either match = returning", async () => {
    const earlier = { emails: new Set(["old@x.com"]), phones: new Set(["1111111111"]) };
    const has = async ({ email, phone }) => earlier.emails.has(email) || earlier.phones.has(phone);
    const r = await classifyCustomers(
      [
        o("1", "new@x.com", "01222222222", 1),
        o("2", "old@x.com", "01333333333", 2), // email used before
        o("3", "fresh@x.com", "01111111111", 3), // phone used before
      ],
      has,
    );
    expect(r).toEqual({ newCustomers: 1, returningCustomers: 2, failed: 0 });
  });

  it("counts per order: a customer's first order today is new, their later orders today are returning", async () => {
    let calls = 0;
    const has = async () => { calls++; return false; };
    const r = await classifyCustomers(
      [o("1", "a@x.com", "01222222222", 1), o("2", "", "+20 122 222 2222", 2), o("3", "a@x.com", "01999999999", 3)],
      has,
    );
    expect(r).toEqual({ newCustomers: 1, returningCustomers: 2, failed: 0 });
    expect(calls).toBe(1); // later same-day orders need no database read
  });

  it("two orders minutes apart by one new customer = 1 new + 1 returning", async () => {
    const r = await classifyCustomers(
      [o("W-1", "z@x.com", "01011112222", 100), o("W-2", "z@x.com", "01011112222", 400)],
      async () => false,
    );
    expect(r).toEqual({ newCustomers: 1, returningCustomers: 1, failed: 0 });
  });

  it("a customer with an earlier order (before today) is returning on every order today", async () => {
    const r = await classifyCustomers(
      [o("1", "old@x.com", "01011112222", 1), o("2", "old@x.com", "01011112222", 2)],
      async () => true,
    );
    expect(r).toEqual({ newCustomers: 0, returningCustomers: 2, failed: 0 });
  });

  it("orders without phone or email are ignored; failed lookups and the lookup cap are counted as failed", async () => {
    let calls = 0;
    const has = async () => { calls++; if (calls === 1) throw new Error("x"); return false; };
    const r = await classifyCustomers(
      [o("1", "a@x.com", "", 1), o("2", "", "", 2), o("3", "b@x.com", "", 3), o("4", "c@x.com", "", 4)],
      has,
      2,
    );
    expect(r).toEqual({ newCustomers: 1, returningCustomers: 0, failed: 2 });
  });
});

import { STATUS_LABEL_AR, STATUS } from "../src/lib/liveStats";

describe("session stage badges", () => {
  it("use the funnel wording", () => {
    expect(STATUS_LABEL_AR[STATUS.BROWSING]).toBe("تصفّح");
    expect(STATUS_LABEL_AR[STATUS.CART]).toBe("سلة");
    expect(STATUS_LABEL_AR[STATUS.CHECKOUT]).toBe("صفحة الدفع");
    expect(STATUS_LABEL_AR[STATUS.PURCHASED]).toBe("تم الشراء");
  });

  it("keeps test orders out of the live numbers", () => {
    expect(isCountedOrder({ "Financial Status": "pending", Name: "W-1", isTest: true })).toBe(false);
    expect(isCountedOrder({ "Financial Status": "pending", Name: "W-1", isTest: false })).toBe(true);
  });
});
