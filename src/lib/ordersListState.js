// Pure helpers for the admin orders list: merging pages without duplicates and
// keeping the list in sessionStorage so "back" from an order restores it with
// zero Firestore reads. No React, no network.

export const LIST_TABS = ["wind", "shopify", "all", "abandoned"];
// A saved list older than this is not shown: the tab is fetched again.
// Back from an order inside this window still costs no reads.
export const LIST_TTL_MS = 3 * 60 * 1000;
// The abandoned tab changes constantly (carts are rewritten on every save), so it never restores.
export const NEVER_RESTORE_TABS = ["abandoned"];
export function isRestorable(tab, state, now = Date.now()) {
  if (!state || NEVER_RESTORE_TABS.includes(tab)) return false;
  const at = Number(state.fetchedAt) || 0;
  return at > 0 && now - at >= 0 && now - at <= LIST_TTL_MS;
}

const DATA_KEY = "wind_admin_orders_list_v1";
const UI_KEY = "wind_admin_orders_ui_v1";

// Append `incoming` to `existing`, dropping any id already present
// (a new order inserted between two loads can shift a row onto the next page).
export function mergeById(existing, incoming) {
  const seen = new Set();
  const out = [];
  for (const o of [...(existing || []), ...(incoming || [])]) {
    const id = o && o.id;
    if (id === undefined || id === null) { out.push(o); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(o);
  }
  return out;
}

// Same order the server uses: "Created at" text (Cairo "YYYY-MM-DD HH:MM:SS")
// descending, then document id descending as the tiebreaker.
export function compareOrdersDesc(a, b) {
  const ca = String(a?.["Created at"] ?? "");
  const cb = String(b?.["Created at"] ?? "");
  if (ca !== cb) return ca < cb ? 1 : -1;
  const ia = String(a?.id ?? "");
  const ib = String(b?.id ?? "");
  if (ia === ib) return 0;
  return ia < ib ? 1 : -1;
}

export function parseListUrl(search) {
  const p = new URLSearchParams(search || "");
  const tab = LIST_TABS.includes(p.get("tab")) ? p.get("tab") : null;
  const n = Number.parseInt(p.get("page") || "", 10);
  return { tab, page: Number.isFinite(n) && n >= 1 ? n : null };
}

export function buildListUrl(tab, page) {
  return `?tab=${encodeURIComponent(tab)}&page=${Math.max(1, page | 0)}`;
}

function read(storage, key) {
  try {
    const raw = storage?.getItem(key);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" ? v : null;
  } catch (_) { return null; }
}
function write(storage, key, value) {
  try { storage?.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
}

// tabs: { [tab]: { orders, cursor, hasMore, fetchedAt } }
export const loadTabs = (storage) => {
  const v = read(storage, DATA_KEY);
  const out = {};
  for (const t of LIST_TABS) {
    const s = v?.[t];
    if (s && Array.isArray(s.orders)) {
      out[t] = { orders: s.orders, cursor: s.cursor || null, hasMore: s.hasMore === true, fetchedAt: Number(s.fetchedAt) || 0 };
    }
  }
  return out;
};
export const saveTabs = (storage, tabs) => write(storage, DATA_KEY, tabs);
export const loadUi = (storage) => read(storage, UI_KEY);
export const saveUi = (storage, ui) => write(storage, UI_KEY, ui);
