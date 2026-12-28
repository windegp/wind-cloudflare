// Live View — pure helpers (no network, no React), unit-tested.
//
// Input is the RTDB `LiveSessions` map written by LiveTracker. Everything the
// screen shows is derived here from real data; nothing is invented. When a
// field is missing (older clients, no geo yet) the helpers return null/empty
// so the screen can show an honest empty state.

import { isTestOrder } from "./analytics-helpers";

export const ACTIVE_WINDOW_MS = 90000;

export const STATUS = {
  BROWSING: "browsing",
  CART: "active_cart",
  CHECKOUT: "checkout",
  PURCHASED: "purchased",
};

/** Stage badge text for a session row; same words as the funnel columns. */
export const STATUS_LABEL_AR = {
  [STATUS.BROWSING]: "تصفّح",
  [STATUS.CART]: "سلة",
  [STATUS.CHECKOUT]: "صفحة الدفع",
  [STATUS.PURCHASED]: "تم الشراء",
};

function sessionTime(session) {
  const server = session?.lastActive;
  const client = session?.lastActiveClient;
  if (typeof server === "number" && Number.isFinite(server) && server > 0) return server;
  if (typeof client === "number" && Number.isFinite(client) && client > 0) return client;
  return 0;
}

const VID_RE = /^[0-9a-f]{32}$/;

/**
 * Raw LiveSessions map -> active visitors, newest first.
 * - Only sessions with a heartbeat inside the window count. A session with no
 *   usable timestamp is NOT counted (the old board counted it as "now").
 * - Several tabs of the same browser (same wind_vid) collapse to one visitor:
 *   the most recently active tab represents them, so "visitors now" and the
 *   session list agree. Sessions without a vid stay separate.
 */
export function activeVisitors(raw, now = Date.now(), windowMs = ACTIVE_WINDOW_MS) {
  if (!raw || typeof raw !== "object") return [];
  const byKey = new Map();
  for (const [id, s] of Object.entries(raw)) {
    if (!s || typeof s !== "object") continue;
    const last = sessionTime(s);
    if (!last || now - last >= windowMs) continue;
    const vid = typeof s.vid === "string" && VID_RE.test(s.vid) ? s.vid : "";
    const key = vid || `sess:${id}`;
    const item = {
      id,
      vid,
      path: typeof s.path === "string" ? s.path : "/",
      status: Object.values(STATUS).includes(s.status) ? s.status : STATUS.BROWSING,
      cartValue: Number(s.cartValue) > 0 ? Number(s.cartValue) : 0,
      itemsCount: Number(s.itemsCount) > 0 ? Number(s.itemsCount) : 0,
      device: s.device === "Mobile" || s.device === "Desktop" ? s.device : "",
      country: typeof s.country === "string" ? s.country.toUpperCase().slice(0, 2) : "",
      city: typeof s.city === "string" ? s.city.slice(0, 80) : "",
      lat: Number.isFinite(Number(s.lat)) && s.lat !== null && s.lat !== "" ? Number(s.lat) : null,
      lon: Number.isFinite(Number(s.lon)) && s.lon !== null && s.lon !== "" ? Number(s.lon) : null,
      lastActive: last,
      ageSec: Math.max(0, Math.floor((now - last) / 1000)),
    };
    const prev = byKey.get(key);
    if (!prev || item.lastActive > prev.lastActive) byKey.set(key, item);
  }
  return [...byKey.values()].sort((a, b) => b.lastActive - a.lastActive);
}

/**
 * Cumulative funnel over the currently active visitors:
 * carts = anyone with a cart or further, checkout = checkout or purchased,
 * purchased = purchased. Each column is a subset of the one before it.
 */
export function funnelCounts(visitors) {
  let carts = 0;
  let checkout = 0;
  let purchased = 0;
  for (const v of visitors || []) {
    if (v.status === STATUS.CART) carts++;
    else if (v.status === STATUS.CHECKOUT) { carts++; checkout++; }
    else if (v.status === STATUS.PURCHASED) { carts++; checkout++; purchased++; }
  }
  return { carts, checkout, purchased };
}

/** Column heights as 0..1 relative to the first column (carts). */
export function funnelHeights({ carts, checkout, purchased }) {
  if (!carts) return { carts: 0, checkout: 0, purchased: 0 };
  return { carts: 1, checkout: checkout / carts, purchased: purchased / carts };
}

const CITY_AR = {
  cairo: "القاهرة", giza: "الجيزة", alexandria: "الإسكندرية", mansoura: "المنصورة",
  tanta: "طنطا", asyut: "أسيوط", assiut: "أسيوط", aswan: "أسوان", luxor: "الأقصر",
  "port said": "بورسعيد", suez: "السويس", ismailia: "الإسماعيلية", zagazig: "الزقازيق",
  damietta: "دمياط", hurghada: "الغردقة", "sharm el-sheikh": "شرم الشيخ",
  "sharm el sheikh": "شرم الشيخ", faiyum: "الفيوم", "beni suef": "بني سويف",
  minya: "المنيا", sohag: "سوهاج", qena: "قنا", "shubra el-kheima": "شبرا الخيمة",
  "6th of october city": "السادس من أكتوبر", "new cairo": "القاهرة الجديدة",
  banha: "بنها", "kafr el-sheikh": "كفر الشيخ", damanhur: "دمنهور", shibin: "شبين الكوم",
  marsa: "مرسى مطروح", "marsa matruh": "مرسى مطروح",
};

export function countryNameAr(code) {
  if (!code) return "";
  try {
    return new Intl.DisplayNames(["ar"], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
}

export function cityNameAr(city) {
  if (!city) return "";
  return CITY_AR[city.trim().toLowerCase()] || city;
}

/** "مصر — القاهرة", or just the country, or "" when geo is unknown. */
export function locationLabel(v) {
  if (!v || !v.country) return "";
  const country = countryNameAr(v.country);
  const city = cityNameAr(v.city);
  return city ? `${country} — ${city}` : country;
}

/**
 * Sessions by location, biggest first. Visitors with no geo (older clients,
 * geo lookup failed) are counted separately as `unknown`, never hidden.
 */
export function groupByLocation(visitors, limit = 6) {
  const map = new Map();
  let unknown = 0;
  for (const v of visitors || []) {
    const label = locationLabel(v);
    if (!label) { unknown++; continue; }
    map.set(label, (map.get(label) || 0) + 1);
  }
  const rows = [...map.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ar"))
    .slice(0, limit);
  const max = rows.length ? rows[0].count : 0;
  return { rows: rows.map(r => ({ ...r, ratio: max ? r.count / max : 0 })), unknown };
}

/** Visitor dots for the globe: only sessions that carry coordinates. */
export function visitorDots(visitors) {
  return (visitors || [])
    .filter(v => v.lat !== null && v.lon !== null)
    .map(v => ({ lat: v.lat, lon: v.lon }));
}

/** Percent change vs a previous value; null when there is no baseline. */
export function percentChange(current, previous) {
  const c = Number(current);
  const p = Number(previous);
  if (!Number.isFinite(c) || !Number.isFinite(p) || p <= 0) return null;
  return Math.round(((c - p) / p) * 100);
}

export function ageLabel(sec) {
  if (sec < 60) return `منذ ${sec} ث`;
  return `منذ ${Math.floor(sec / 60)} د`;
}

// Approximate centres of Egypt's governorates (the names the checkout form
// stores in "Shipping Province"), for placing order dots on the globe.
export const GOVERNORATE_COORDS = {
  "القاهرة": [30.04, 31.24], "الجيزة": [30.01, 31.21], "الإسكندرية": [31.2, 29.92],
  "الدقهلية": [31.04, 31.38], "القليوبية": [30.41, 31.21], "الشرقية": [30.59, 31.5],
  "المنوفية": [30.55, 30.99], "الغربية": [30.79, 31.0], "البحيرة": [31.04, 30.47],
  "دمياط": [31.42, 31.82], "بورسعيد": [31.26, 32.3], "السويس": [29.97, 32.55],
  "الإسماعيلية": [30.6, 32.27], "كفر الشيخ": [31.11, 30.94], "الفيوم": [29.31, 30.84],
  "بني سويف": [29.07, 31.1], "المنيا": [28.11, 30.75], "أسيوط": [27.18, 31.18],
  "سوهاج": [26.56, 31.69], "قنا": [26.16, 32.72], "الأقصر": [25.69, 32.64],
  "أسوان": [24.09, 32.9], "البحر الأحمر": [27.26, 33.81], "الوادي الجديد": [25.45, 30.55],
  "مطروح": [31.35, 27.24], "شمال سيناء": [31.13, 33.8], "جنوب سيناء": [28.24, 33.62],
};

/** Orders (already filtered to today) -> dots by governorate, with counts. */
export function orderDots(provinces) {
  const counts = new Map();
  let unplaced = 0;
  for (const p of provinces || []) {
    const key = String(p || "").trim();
    if (GOVERNORATE_COORDS[key]) counts.set(key, (counts.get(key) || 0) + 1);
    else unplaced++;
  }
  return {
    dots: [...counts.entries()].map(([name, count]) => ({
      name,
      count,
      lat: GOVERNORATE_COORDS[name][0],
      lon: GOVERNORATE_COORDS[name][1],
    })),
    unplaced,
  };
}

/** Orthographic projection onto a unit disc. Returns null when on the far side. */
export function projectOrtho(lat, lon, centerLat, centerLon) {
  const la = (lat * Math.PI) / 180;
  const lo = (lon * Math.PI) / 180;
  const la0 = (centerLat * Math.PI) / 180;
  const lo0 = (centerLon * Math.PI) / 180;
  const cosc = Math.sin(la0) * Math.sin(la) + Math.cos(la0) * Math.cos(la) * Math.cos(lo - lo0);
  if (cosc <= 0) return null;
  return {
    x: Math.cos(la) * Math.sin(lo - lo0),
    y: Math.cos(la0) * Math.sin(la) - Math.sin(la0) * Math.cos(la) * Math.cos(lo - lo0),
    cosc,
  };
}

/** Orders that count as real orders (same rules as dashboard-stats). */
export function isCountedOrder(o) {
  if (!o) return false;
  // 🧪 طلب تجريبي: بيتشال من أرقام اللايف ومن تصنيف عميل جديد/عائد.
  if (isTestOrder(o)) return false;
  const status = o["Financial Status"];
  // `converted` = مسودة سلة صار لها طلب حقيقي، فهي مستند تاني لنفس الطلب.
  if (status === "deleted" || status === "abandoned" || status === "converted" || status === "pending_payment") return false;
  if (o.Name && String(o.Name).startsWith("DRAFT-")) return false;
  if (String(o.id || "").startsWith("WIND-A-")) return false;
  return true;
}

export function normalizeEmail(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s.includes("@") ? s : "";
}

/** Egyptian-style phone key: digits only, last 10 digits (drops 0 / 20 / +20 / 0020). */
export function normalizePhone(v) {
  const d = String(v ?? "").replace(/\D/g, "");
  if (d.length < 7) return "";
  return d.slice(-10);
}

/** Stored spellings to look up one phone key (orders keep the number as typed). */
export function phoneVariants(key) {
  if (!key) return [];
  return [key, `0${key}`, `20${key}`, `+20${key}`, `0020${key}`];
}

/**
 * New vs returning, one count per real ORDER placed today. An order is new
 * only when neither its phone nor its email appears on an earlier real order;
 * either one matching makes it returning. Earlier orders include the same
 * day's: a customer's first order today is new, their next order today (same
 * phone or email) is returning.
 *
 * `todayOrders`: [{ name, email, phone, ms }] real orders created today.
 * `hasEarlier({ email, phone })`: async, true when an earlier real order (not
 * one of today's) matches that email or phone; may throw on a failed read.
 * `maxLookups` caps database reads; orders without phone and email are ignored,
 * and lookups that fail or exceed the cap are counted in `failed`.
 */
export async function classifyCustomers(todayOrders, hasEarlier, maxLookups = 80) {
  const sorted = [...(todayOrders || [])].sort((a, b) => (a.ms || 0) - (b.ms || 0));
  const seen = new Set();
  const out = { newCustomers: 0, returningCustomers: 0, failed: 0 };
  let lookups = 0;
  for (const o of sorted) {
    const email = normalizeEmail(o.email);
    const phone = normalizePhone(o.phone);
    const keys = [email && `e:${email}`, phone && `p:${phone}`].filter(Boolean);
    if (!keys.length) continue; // no phone and no email: not a real order for this count
    if (keys.some(k => seen.has(k))) {
      keys.forEach(k => seen.add(k));
      out.returningCustomers++; // same phone or email already ordered earlier today
      continue;
    }
    keys.forEach(k => seen.add(k));
    if (lookups >= maxLookups) {
      out.failed++;
      continue;
    }
    lookups++;
    try {
      if (await hasEarlier({ email, phone })) out.returningCustomers++;
      else out.newCustomers++;
    } catch {
      out.failed++; // read error: left out of both counts, reported as partial by the API
    }
  }
  return out;
}
