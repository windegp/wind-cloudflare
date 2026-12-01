import { describe, expect, it } from "vitest";
import {
  VISITOR_COOKIE,
  buildVisitCommit,
  buildVisitorCookie,
  isBotUserAgent,
  makeVisitorId,
  parseVisitorCookie,
  shouldCountRequest,
} from "@/lib/visitorCount";

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function headersOf(obj) {
  const lower = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: name => lower[String(name).toLowerCase()] ?? null };
}

describe("makeVisitorId", () => {
  it("returns 32 lowercase hex chars and is unique", () => {
    const a = makeVisitorId();
    const b = makeVisitorId();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(b).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });
});

describe("isBotUserAgent", () => {
  it("accepts a normal browser UA", () => {
    expect(isBotUserAgent(CHROME_UA)).toBe(false);
  });
  it("rejects known bots and scripts", () => {
    expect(isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")).toBe(true);
    expect(isBotUserAgent("facebookexternalhit/1.1")).toBe(true);
    expect(isBotUserAgent("WhatsApp/2.23")).toBe(true);
    expect(isBotUserAgent("curl/8.0.1")).toBe(true);
    expect(isBotUserAgent("python-requests/2.31.0")).toBe(true);
    expect(isBotUserAgent("HeadlessChrome/126.0 Safari/537.36")).toBe(true);
  });
  it("rejects missing or trivial UAs", () => {
    expect(isBotUserAgent("")).toBe(true);
    expect(isBotUserAgent(null)).toBe(true);
    expect(isBotUserAgent("x")).toBe(true);
  });
});

describe("shouldCountRequest", () => {
  it("counts a same-origin browser beacon", () => {
    const h = headersOf({ "user-agent": CHROME_UA, "sec-fetch-site": "same-origin" });
    expect(shouldCountRequest(h)).toEqual({ count: true, reason: "ok" });
  });
  it("counts when sec-fetch-site is absent (older browsers)", () => {
    const h = headersOf({ "user-agent": CHROME_UA });
    expect(shouldCountRequest(h).count).toBe(true);
  });
  it("rejects cross-site callers", () => {
    const h = headersOf({ "user-agent": CHROME_UA, "sec-fetch-site": "cross-site" });
    expect(shouldCountRequest(h)).toEqual({ count: false, reason: "sec-fetch-site" });
  });
  it("rejects bot user agents", () => {
    const h = headersOf({ "user-agent": "curl/8.0.1", "sec-fetch-site": "same-origin" });
    expect(shouldCountRequest(h)).toEqual({ count: false, reason: "user-agent" });
  });
  it("rejects prefetch/prerender requests", () => {
    const h = headersOf({ "user-agent": CHROME_UA, purpose: "prefetch" });
    expect(shouldCountRequest(h)).toEqual({ count: false, reason: "prefetch" });
  });
});

describe("parseVisitorCookie", () => {
  const vid = "0123456789abcdef0123456789abcdef";
  it("parses a valid cookie among others", () => {
    expect(parseVisitorCookie(`a=1; ${VISITOR_COOKIE}=${vid}.2026-12-01; b=2`)).toEqual({
      vid,
      countedOn: "2026-12-01",
    });
  });
  it("returns null for missing, malformed, or forged values", () => {
    expect(parseVisitorCookie(null)).toBe(null);
    expect(parseVisitorCookie("")).toBe(null);
    expect(parseVisitorCookie("a=1; b=2")).toBe(null);
    expect(parseVisitorCookie(`${VISITOR_COOKIE}=nottoday`)).toBe(null);
    expect(parseVisitorCookie(`${VISITOR_COOKIE}=${vid}`)).toBe(null);
    expect(parseVisitorCookie(`${VISITOR_COOKIE}=${vid}.not-a-date`)).toBe(null);
    expect(parseVisitorCookie(`${VISITOR_COOKIE}=short.2026-12-01`)).toBe(null);
  });
});

describe("buildVisitorCookie", () => {
  it("builds a long-lived first-party cookie carrying vid + count date", () => {
    const vid = "0123456789abcdef0123456789abcdef";
    const c = buildVisitorCookie(vid, "2026-12-01");
    expect(c.startsWith(`${VISITOR_COOKIE}=${vid}.2026-12-01; `)).toBe(true);
    expect(c).toContain("Path=/");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain("Secure");
    expect(c).toContain("Max-Age=31536000");
  });
});

describe("buildVisitCommit", () => {
  it("creates the event doc with a must-not-exist precondition and increments counters", () => {
    const vid = "0123456789abcdef0123456789abcdef";
    const writes = buildVisitCommit({
      vid,
      dateKey: "2026-12-01",
      eventFields: { sessionId: vid, date: "2026-12-01", page: "/" },
    });
    expect(writes).toHaveLength(3);
    expect(writes[0]).toMatchObject({
      collection: "visitor_events",
      id: `${vid}_2026-12-01`,
      create: true,
      data: { sessionId: vid, date: "2026-12-01", page: "/" },
    });
    expect(writes[1]).toEqual({
      collection: "settings",
      id: "siteSettings",
      transform: [
        { fieldPath: "counters.visitors", increment: 1 },
        { fieldPath: "counters.visitorsSinceFix", increment: 1 },
      ],
    });
    expect(writes[2]).toEqual({
      collection: "visitor_days",
      id: "2026-12-01",
      transform: [
        { fieldPath: "count", increment: 1 },
        { fieldPath: "newVisitors", increment: 1 },
      ],
    });
  });

  it("counts a returning browser under returningVisitors", () => {
    const vid = "0123456789abcdef0123456789abcdef";
    const writes = buildVisitCommit({
      vid,
      dateKey: "2026-12-01",
      eventFields: { sessionId: vid, date: "2026-12-01", returning: true },
      returning: true,
    });
    expect(writes[2].transform).toEqual([
      { fieldPath: "count", increment: 1 },
      { fieldPath: "returningVisitors", increment: 1 },
    ]);
  });
});
