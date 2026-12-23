// Pure helpers for the admin orders list: merging pages without duplicates and
// keeping the list in sessionStorage so "back" from an order restores it with
// zero Firestore reads. No React, no network.

import { parseDateToMs } from "@/lib/analytics-helpers";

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

// Old orders were saved with an en-US stamp ("9/15/2025, 4:00:00 PM"); newer ones with
// "YYYY-MM-DD HH:MM:SS". Firestore sorts both as TEXT, so the old stamps land in the wrong
// place in the server order (months 3-9 sort above every 2026 stamp). The page therefore sorts
// by the real time, not by the text.
export const hasIsoStamp = (o) => /^\d{4}-\d{2}-\d{2}/.test(String(o?.["Created at"] ?? ""));
export function orderTimeMs(o) {
  const ms = parseDateToMs(o?.["Created at"]);
  return Number.isFinite(ms) ? ms : NaN;
}
export function compareOrdersDesc(a, b) {
  const ta = orderTimeMs(a);
  const tb = orderTimeMs(b);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
  if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
  const ca = String(a?.["Created at"] ?? "");
  const cb = String(b?.["Created at"] ?? "");
  if (ca !== cb) return ca < cb ? 1 : -1;
  const ia = String(a?.id ?? "");
  const ib = String(b?.id ?? "");
  if (ia === ib) return 0;
  return ia < ib ? 1 : -1;
}

// كل مستند في `Orders` ينتمي لنوع واحد بالضبط، وهذا النوع وحده يقرر أين يظهر:
//   order      طلب حقيقي (بما فيه طلب البطاقة المنتظر للدفع) → تبويبات الطلبات
//   abandoned  سلة متروكة لم يكتمل لها طلب           → تبويب السلات المتروكة
//   converted  مسودة صار لها طلب حقيقي               → لا تُعرض في أي تبويب
//   deleted    محذوف                                → لا يُعرض
// قبل ذلك كان التصنيف بوليان واحد يخلط الحالات: `pending_payment` كانت تُحسب
// مسودة (فطلب بطاقة حقيقي يختفي من الطلبات ويظهر في السلات)، و`converted`
// كانت تُحسب مسودة (فتبقى المسودة المحوَّلة في السلات بعد أن صار لها طلب).
export const ORDER_KINDS = {
  ORDER: "order",
  ABANDONED: "abandoned",
  CONVERTED: "converted",
  DELETED: "deleted",
};

const DRAFT_NAME_PREFIXES = ["DRAFT-", "WIND-A-"];

// علامة المستند المسودة: اسم مشتق أو `attemptOrderId`. الطلب الحقيقي لا يحمل أيًّا منهما.
export const isDraftDocument = (o) => {
  const name = typeof o?.Name === "string" ? o.Name : "";
  if (DRAFT_NAME_PREFIXES.some((prefix) => name.startsWith(prefix))) return true;
  return typeof o?.attemptOrderId === "string" && o.attemptOrderId.length > 0;
};

export function orderKind(o) {
  if (!o || typeof o !== "object") return ORDER_KINDS.ORDER;
  const status = String(o["Financial Status"] || "").toLowerCase();
  if (status === "deleted") return ORDER_KINDS.DELETED;
  if (status === "converted") return ORDER_KINDS.CONVERTED;
  if (status === "abandoned") return ORDER_KINDS.ABANDONED;
  // مستند بعلامة مسودة وبلا حالة مسودة صريحة: مسودة لم تُكتب حالتها بعد.
  if (isDraftDocument(o)) return ORDER_KINDS.ABANDONED;
  return ORDER_KINDS.ORDER;
}

/** مسودة سلة متروكة فعلًا (لا محوَّلة، ولا طلب حقيقي). */
export const isAbandonedDraft = (o) => orderKind(o) === ORDER_KINDS.ABANDONED;

// Would this document be shown on this tab (before the status filter and search)?
export function isVisibleInTab(o, tab) {
  const kind = orderKind(o);
  if (kind === ORDER_KINDS.DELETED || kind === ORDER_KINDS.CONVERTED) return false;
  if (tab === "abandoned") return kind === ORDER_KINDS.ABANDONED;
  if (kind === ORDER_KINDS.ABANDONED) return false;
  if (tab === "shopify") return o.data_source === "Shopify_Import" || !o.data_source;
  if (tab === "wind") return o.data_source === "WIND_Web";
  return true;
}

export const PAGE_SIZE = 10;
export const MAX_FETCHES_PER_ACTION = 10;

const countReady = (orders, tab) => orders.filter((o) => isVisibleInTab(o, tab) && hasIsoStamp(o)).length;

// Keep fetching raw pages (cursor) until the tab has `target` visible orders, the data
// ends, or `maxFetches` is reached. Rows with the old stamp are loaded too but do not count
// toward the target (they sit in the wrong place in the server order).
// fetchPage(cursor) -> { orders, nextCursor, hasMore }. Returns { state, fetches, capped }.
export async function fillVisible({ state, tab, target, fetchPage, maxFetches = MAX_FETCHES_PER_ACTION }) {
  let cur = { orders: state.orders || [], cursor: state.cursor || null, hasMore: state.hasMore !== false, fetchedAt: state.fetchedAt };
  let fetches = 0;
  while (cur.hasMore && countReady(cur.orders, tab) < target && fetches < maxFetches) {
    const page = await fetchPage(cur.cursor);
    fetches += 1;
    cur = {
      ...cur,
      orders: mergeById(cur.orders, page.orders),
      cursor: page.nextCursor || cur.cursor,
      hasMore: page.hasMore === true && !!page.nextCursor,
    };
  }
  return { state: cur, fetches, capped: cur.hasMore && countReady(cur.orders, tab) < target };
}

// Next full page target: pages already complete + 1, in rows.
export const nextTarget = (orders, tab) => (Math.floor(countReady(orders, tab) / PAGE_SIZE) + 1) * PAGE_SIZE;

// Rows to show. While more data exists and no search/status filter is active, only whole
// pages of 10 are shown; the extra rows already read wait in the list for the next page.
export function pageRows(sortedVisible, { hasMore, filtersActive }) {
  if (!hasMore || filtersActive) return sortedVisible;
  const ready = sortedVisible.filter(hasIsoStamp).length;
  const limit = Math.floor(ready / PAGE_SIZE) * PAGE_SIZE;
  return limit > 0 ? sortedVisible.slice(0, limit) : sortedVisible;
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
