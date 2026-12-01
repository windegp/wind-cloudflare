// Server-side visitor counting — pure helpers (no network), unit-testable.
//
// One counted visit = one real browser document load, once per visitor per
// Cairo day, written by the server with the service account. The browser only
// sends a beacon; it can no longer write the counters itself.
//
// Dedupe: a first-party cookie `wind_vid` holds `<visitorId>.<YYYY-MM-DD>`
// where the date is the last Cairo day this visitor was counted. All tabs of
// the same browser share it, so two tabs are one visitor.

export const VISITOR_COOKIE = "wind_vid";
export const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

// Known non-human user agents (crawlers, fetchers, scripts). Only automated
// agents are listed: no country or data-center filtering, and in-app browsers
// (Facebook, WeChat, NAVER, Daum, ...) are real visitors and are not matched.
// The beacon itself is the primary filter
// (only real browsers run it); this list stops headless/scripted callers.
const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|facebot|whatsapp|telegrambot|discordbot|twitterbot|linkedinbot|headless|phantom|puppeteer|playwright|selenium|lighthouse|pagespeed|pingdom|uptimerobot|statuscake|datadog|site24x7|gtmetrix|curl|wget|python-requests|python-urllib|aiohttp|httpx|httpclient|okhttp|java\/|go-http-client|node-fetch|undici|axios|postman|insomnia|scrapy|masscan|zgrab|google-read-aloud|google-inspectiontool|googleother|google-site-verification|google-safety|google-pagerenderer|google-structured-data|google favicon|apis-google|feedfetcher|mediapartners|storebot|ia_archiver|bytespider|ahrefs|semrush|mj12|exabot|rogerbot/i;

export function isBotUserAgent(userAgent) {
  if (typeof userAgent !== "string" || userAgent.trim().length < 10) return true;
  return BOT_UA_PATTERN.test(userAgent);
}

/**
 * Decide whether a beacon request may count a visit.
 * `headers` is a Headers instance (or anything with .get()).
 * Returns { count: boolean, reason: string } so tests can assert the why.
 */
export function shouldCountRequest(headers) {
  const get = name => headers.get(name) || "";
  if (isBotUserAgent(get("user-agent"))) return { count: false, reason: "user-agent" };
  // A same-origin fetch from our own page carries sec-fetch-site: same-origin.
  // Older browsers omit it — allow; cross-site callers are rejected when present.
  const fetchSite = get("sec-fetch-site").toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site") {
    return { count: false, reason: "sec-fetch-site" };
  }
  const purpose = `${get("purpose")} ${get("sec-purpose")} ${get("x-moz")}`.toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("prerender")) {
    return { count: false, reason: "prefetch" };
  }
  return { count: true, reason: "ok" };
}

export function makeVisitorId(randomValues) {
  const fill = randomValues || (bytes => crypto.getRandomValues(bytes));
  const bytes = new Uint8Array(16);
  fill(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Parse the raw Cookie header for `wind_vid` → { vid, countedOn } | null.
 */
export function parseVisitorCookie(cookieHeader) {
  if (typeof cookieHeader !== "string" || !cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== VISITOR_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    const dot = value.lastIndexOf(".");
    if (dot === -1) return null;
    const vid = value.slice(0, dot);
    const countedOn = value.slice(dot + 1);
    if (!/^[0-9a-f]{32}$/.test(vid)) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(countedOn)) return null;
    return { vid, countedOn };
  }
  return null;
}

export function buildVisitorCookie(vid, dateKey) {
  return `${VISITOR_COOKIE}=${vid}.${dateKey}; Max-Age=${VISITOR_COOKIE_MAX_AGE}; Path=/; SameSite=Lax; Secure`;
}

/**
 * The atomic write for one counted visit, as serverOrderStore.commit() writes:
 *  1. create visitor_events/{vid}_{date}  — precondition "must not exist",
 *     so a duplicate visit fails the WHOLE commit and can never double-count.
 *  2. increment the all-time counters on settings/siteSettings.
 *  3. increment visitor_days/{date}.count —
 *     "today" becomes a single doc read, with no client-triggered rollover logic.
 */
export function buildVisitCommit({ vid, dateKey, eventFields }) {
  return [
    {
      collection: "visitor_events",
      id: `${vid}_${dateKey}`,
      create: true,
      data: eventFields,
    },
    {
      collection: "settings",
      id: "siteSettings",
      transform: [
        { fieldPath: "counters.visitors", increment: 1 },
        { fieldPath: "counters.visitorsSinceFix", increment: 1 },
      ],
    },
    {
      collection: "visitor_days",
      id: dateKey,
      transform: [{ fieldPath: "count", increment: 1 }],
    },
  ];
}
