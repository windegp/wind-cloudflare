import { describe, expect, it } from "vitest";
import {
  mergeById, compareOrdersDesc, parseListUrl, buildListUrl,
  loadTabs, saveTabs, loadUi, saveUi, isRestorable, LIST_TTL_MS,
  fillVisible, nextTarget, pageRows, isVisibleInTab, hasIsoStamp, isAbandonedDraft,
  orderKind, ORDER_KINDS,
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

  it("compareOrdersDesc sorts by real time, so old en-US stamps do not jump to the top", () => {
    const rows = [
      { id: "old", "Created at": "9/15/2025, 4:00:00 PM" },
      { id: "new", "Created at": "2026-12-01 10:00:00" },
      { id: "mid", "Created at": "2026-03-01 10:00:00" },
    ].sort(compareOrdersDesc);
    expect(rows.map((o) => o.id)).toEqual(["new", "mid", "old"]);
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

  // ---- fill 10 visible per page -------------------------------------------------
  const mkStore = (docs) => {
    const sorted = [...docs].sort((a, b) =>
      a["Created at"] !== b["Created at"] ? (a["Created at"] < b["Created at"] ? 1 : -1) : (a.id < b.id ? 1 : -1));
    const calls = [];
    const fetchPage = async (cur) => {
      let rows = sorted;
      if (cur) rows = rows.filter((o) => o["Created at"] < cur.afterCreated || (o["Created at"] === cur.afterCreated && o.id < cur.afterId));
      rows = rows.slice(0, 10);
      calls.push(rows.length);
      const l = rows[rows.length - 1];
      return { orders: rows, hasMore: rows.length === 10, nextCursor: l ? { afterCreated: l["Created at"], afterId: l.id } : null };
    };
    return { fetchPage, calls };
  };
  const mixed = () => Array.from({ length: 200 }, (_, i) => ({
    id: `W-${String(i).padStart(4, "0")}`,
    "Created at": `2026-11-${String(28 - Math.floor(i / 8)).padStart(2, "0")} 10:00:${String(i % 8).padStart(2, "0")}`,
    data_source: "WIND_Web",
    "Financial Status": i % 3 === 0 ? "abandoned" : i % 7 === 0 ? "deleted" : "paid",
    Name: i % 11 === 0 ? `DRAFT-${i}` : `WIND-${i}`,
  }));

  it("fills each page to 10 visible orders and never loses or repeats one", async () => {
    const docs = mixed();
    const { fetchPage, calls } = mkStore(docs);
    let state = { orders: [], cursor: null, hasMore: true };
    const seen = [];
    for (let page = 1; page <= 4; page++) {
      const r = await fillVisible({ state, tab: "wind", target: nextTarget(state.orders, "wind"), fetchPage });
      state = r.state;
      const rows = pageRows(state.orders.filter((o) => isVisibleInTab(o, "wind")).sort(compareOrdersDesc), { hasMore: state.hasMore, filtersActive: false });
      expect(rows.length).toBe(page * 10);
      seen.push(...rows.slice((page - 1) * 10));
    }
    expect(new Set(seen.map((o) => o.id)).size).toBe(seen.length);
    const expected = docs.filter((o) => isVisibleInTab(o, "wind")).sort(compareOrdersDesc).slice(0, 40).map((o) => o.id);
    expect(seen.slice(0, 40).map((o) => o.id)).toEqual(expected);
    expect(calls.every((n) => n === 10)).toBe(true);
  });

  it("caps reads per action and keeps the button alive", async () => {
    const docs = Array.from({ length: 400 }, (_, i) => ({ id: `A-${i}`, "Created at": `2026-11-20 10:${String(i % 60).padStart(2, "0")}:00`, data_source: "WIND_Web", "Financial Status": "paid", Name: `W${i}` }));
    const { fetchPage, calls } = mkStore(docs);
    const r = await fillVisible({ state: { orders: [], cursor: null, hasMore: true }, tab: "abandoned", target: 10, fetchPage });
    expect(calls.length).toBe(10);
    expect(r.capped).toBe(true);
    expect(r.state.hasMore).toBe(true);
  });

  it("old en-US stamped orders do not count toward a page and sort to the end", async () => {
    const legacy = ["3/5/2025, 1:00:00 PM", "9/15/2025, 4:00:00 PM", "7/2/2025, 9:00:00 AM"].map((c, i) => ({ id: `L${i}`, "Created at": c, data_source: "WIND_Web", "Financial Status": "paid", Name: `L${i}` }));
    const iso = Array.from({ length: 25 }, (_, i) => ({ id: `I${String(i).padStart(2, "0")}`, "Created at": `2026-11-${String(28 - i).padStart(2, "0")} 10:00:00`, data_source: "WIND_Web", "Financial Status": "paid", Name: `I${i}` }));
    const { fetchPage } = mkStore([...legacy, ...iso]);
    const r = await fillVisible({ state: { orders: [], cursor: null, hasMore: true }, tab: "wind", target: 10, fetchPage });
    const rows = pageRows(r.state.orders.filter((o) => isVisibleInTab(o, "wind")).sort(compareOrdersDesc), { hasMore: r.state.hasMore, filtersActive: false });
    expect(rows).toHaveLength(10);
    expect(rows.every(hasIsoStamp)).toBe(true);
    expect(rows[0].id).toBe("I00");
  });

  it("shows partial rows when a search is active or the data has ended", () => {
    const rows = Array.from({ length: 14 }, (_, i) => ({ id: `r${i}`, "Created at": `2026-11-${10 + i} 10:00:00` }));
    expect(pageRows(rows, { hasMore: true, filtersActive: false })).toHaveLength(10);
    expect(pageRows(rows, { hasMore: true, filtersActive: true })).toHaveLength(14);
    expect(pageRows(rows, { hasMore: false, filtersActive: false })).toHaveLength(14);
  });
});

describe("مسودة السلة لا تظهر في تبويب طلبات الموقع", () => {
  const realOrder = { id: "WIND-D-1", Name: "WIND-D-1", "Financial Status": "pending", data_source: "WIND_Web", "Order Number": 1863 };
  const convertedDraft = { id: "WIND-A-1", Name: "WIND-A-c368037a", "Financial Status": "converted", data_source: "WIND_Web", attemptOrderId: "WIND-D-1", Total: 1660 };
  const abandonedDraft = { id: "WIND-A-2", Name: "WIND-A-2", "Financial Status": "abandoned", data_source: "WIND_Web", attemptOrderId: "WIND-D-2" };

  it("الطلب الحقيقي يظهر في «wind»", () => {
    expect(isVisibleInTab(realOrder, "wind")).toBe(true);
  });

  it("المسودة المحوَّلة لا تظهر في أي تبويب بعد أن صار لها طلب حقيقي", () => {
    for (const tab of ["wind", "shopify", "all", "abandoned"]) {
      expect(isVisibleInTab(convertedDraft, tab)).toBe(false);
    }
  });

  it("المسودة المتروكة في تبويب السلات وحده", () => {
    expect(isVisibleInTab(abandonedDraft, "wind")).toBe(false);
    expect(isVisibleInTab(abandonedDraft, "abandoned")).toBe(true);
    expect(isVisibleInTab(abandonedDraft, "all")).toBe(false);
    // «converted» ليست سلة متروكة بعد التحويل.
    expect(isAbandonedDraft({ Name: "WIND-A-9", "Financial Status": "converted" })).toBe(false);
    expect(isAbandonedDraft({ Name: "WIND-X", "Financial Status": "converted", attemptOrderId: "WIND-D-9" })).toBe(false);
  });

  it("الطلب الحقيقي لا يُصنَّف مسودة", () => {
    expect(isAbandonedDraft(realOrder)).toBe(false);
  });
});

describe("تصنيف واحد لكل مستند: طلب، سلة، مسودة محوَّلة، محذوف", () => {
  const real = (over = {}) => ({ Name: "WIND-D-1", "Financial Status": "confirmed", data_source: "WIND_Web", ...over });
  const cardPending = () => ({ Name: "WIND-D-2", "Financial Status": "pending_payment", "Payment Method": "card", data_source: "WIND_Web" });
  const cart = (over = {}) => ({ Name: "WIND-A-3", "Financial Status": "abandoned", attemptOrderId: "WIND-D-3", data_source: "WIND_Web", ...over });
  const converted = (over = {}) => ({ Name: "WIND-A-4", "Financial Status": "converted", attemptOrderId: "WIND-D-4", data_source: "WIND_Web", ...over });

  it("الأنواع الأربعة", () => {
    expect(orderKind(real())).toBe(ORDER_KINDS.ORDER);
    expect(orderKind(cart())).toBe(ORDER_KINDS.ABANDONED);
    expect(orderKind(converted())).toBe(ORDER_KINDS.CONVERTED);
    expect(orderKind({ "Financial Status": "deleted" })).toBe(ORDER_KINDS.DELETED);
  });

  it("طلب البطاقة المنتظر للدفع طلبٌ حقيقي لا سلة متروكة", () => {
    expect(orderKind(cardPending())).toBe(ORDER_KINDS.ORDER);
    expect(isVisibleInTab(cardPending(), "wind")).toBe(true);
    expect(isVisibleInTab(cardPending(), "abandoned")).toBe(false);
  });

  it("المحذوف لا يظهر في أي تبويب", () => {
    const deleted = { Name: "WIND-D-5", "Financial Status": "deleted", data_source: "WIND_Web" };
    for (const tab of ["wind", "shopify", "all", "abandoned"]) {
      expect(isVisibleInTab(deleted, tab)).toBe(false);
    }
  });

  it("مسودة بعلامة مسودة وبلا حالة صريحة تُحسب سلة متروكة", () => {
    expect(orderKind({ Name: "DRAFT-9" })).toBe(ORDER_KINDS.ABANDONED);
    expect(orderKind({ Name: "WIND-A-9" })).toBe(ORDER_KINDS.ABANDONED);
    expect(orderKind({ Name: "WIND-D-9", attemptOrderId: "WIND-D-9" })).toBe(ORDER_KINDS.ABANDONED);
  });
});
