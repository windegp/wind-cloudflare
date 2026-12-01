import { describe, expect, it } from "vitest";
import {
  mergeById, compareOrdersDesc, parseListUrl, buildListUrl,
  loadTabs, saveTabs, loadUi, saveUi, isRestorable, LIST_TTL_MS,
} from "@/lib/ordersListState";

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
};

describe("ordersListState", () => {
  it("mergeById drops repeated ids and keeps first-seen order", () => {
    const out = mergeById([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]);
    expect(out.map((o) => o.id)).toEqual(["a", "b", "c"]);
  });

  it("compareOrdersDesc sorts newest first and breaks ties by id desc", () => {
    const rows = [
      { id: "1", "Created at": "2026-11-27 09:00:00" },
      { id: "2", "Created at": "2026-11-28 10:00:00" },
      { id: "3", "Created at": "2026-11-28 10:00:00" },
      { id: "4", "Created at": "2026-11-09 23:59:59" },
    ].sort(compareOrdersDesc);
    expect(rows.map((o) => o.id)).toEqual(["3", "2", "1", "4"]);
  });

  it("Cairo timestamps sort chronologically as text (zero padded)", () => {
    const a = "2026-11-09 23:59:59";
    const b = "2026-11-10 00:00:01";
    const c = "2026-12-01 08:00:00";
    expect([c, a, b].sort().reverse()).toEqual([c, b, a]);
  });

  it("parses and builds the list url", () => {
    expect(parseListUrl("?tab=abandoned&page=3")).toEqual({ tab: "abandoned", page: 3 });
    expect(parseListUrl("?tab=bogus&page=0")).toEqual({ tab: null, page: null });
    expect(buildListUrl("wind", 2)).toBe("?tab=wind&page=2");
  });

  it("round-trips tabs and ui through storage, ignoring garbage", () => {
    const s = mem();
    saveTabs(s, { wind: { orders: [{ id: "a" }], cursor: { afterCreated: "x", afterId: "a" }, hasMore: true, fetchedAt: 5 }, junk: 1 });
    const t = loadTabs(s);
    expect(t.wind.orders).toHaveLength(1);
    expect(t.wind.cursor.afterId).toBe("a");
    expect(t.wind.hasMore).toBe(true);
    expect(t.shopify).toBeUndefined();
    saveUi(s, { tab: "wind", page: 2 });
    expect(loadUi(s)).toEqual({ tab: "wind", page: 2 });
    s.setItem("wind_admin_orders_list_v1", "{bad");
    expect(loadTabs(s)).toEqual({});
  });

  it("restores a saved list only while fresh, and never the abandoned tab", () => {
    const now = 1_000_000_000;
    const fresh = { orders: [], fetchedAt: now - 60_000 };
    const old = { orders: [], fetchedAt: now - LIST_TTL_MS - 1 };
    expect(isRestorable("wind", fresh, now)).toBe(true);
    expect(isRestorable("wind", old, now)).toBe(false);
    expect(isRestorable("abandoned", fresh, now)).toBe(false);
    expect(isRestorable("wind", { orders: [] }, now)).toBe(false);
    expect(isRestorable("wind", { orders: [], fetchedAt: now + 5000 }, now)).toBe(false);
    expect(isRestorable("wind", null, now)).toBe(false);
  });
});
