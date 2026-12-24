// اختبارات كوكي الجلسة: التوقيع، العبث، والانتهاء.
import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  SESSION_CLOCK_SKEW_MS,
  buildSessionToken,
  verifySessionToken,
  sessionCookieHeader,
  clearSessionCookieHeader,
  newSessionId,
  sessionIsValid,
} from "@/lib/customerSession";

const SECRET = "session-secret-for-tests";
const NOW = Date.parse("2026-12-21T12:00:00Z");

describe("buildSessionToken / verifySessionToken", () => {
  it("round-trips a valid token", async () => {
    const sessionId = newSessionId();
    const token = await buildSessionToken({ sessionId, secret: SECRET, issuedAt: NOW });
    expect(await verifySessionToken({ token, secret: SECRET, now: NOW + 1000 }))
      .toEqual({ sessionId, issuedAt: NOW });
  });

  it("rejects a tampered signature, id or issue time", async () => {
    const sessionId = newSessionId();
    const token = await buildSessionToken({ sessionId, secret: SECRET, issuedAt: NOW });
    const [id, issued, sig] = token.split(".");
    // تعديل حتمي: نبدّل آخر حرف إلى قيمة مختلفة دائمًا. النسخة القديمة كانت
    // تكتب "0" حتى لو كان آخر حرف "0" بالفعل، فلا يتغيّر التوقيع ولا يُختبر شيء.
    const lastChar = sig.slice(-1);
    const tamperedSig = `${sig.slice(0, -1)}${lastChar === "0" ? "1" : "0"}`;
    expect(tamperedSig).not.toBe(sig);
    expect(await verifySessionToken({ token: `${id}.${issued}.${tamperedSig}`, secret: SECRET, now: NOW })).toBeNull();
    expect(await verifySessionToken({ token: `${newSessionId()}.${issued}.${sig}`, secret: SECRET, now: NOW })).toBeNull();
    expect(await verifySessionToken({ token: `${id}.${Number(issued) + 1}.${sig}`, secret: SECRET, now: NOW })).toBeNull();
  });

  it("rejects another secret", async () => {
    const sessionId = newSessionId();
    const token = await buildSessionToken({ sessionId, secret: SECRET, issuedAt: NOW });
    expect(await verifySessionToken({ token, secret: "other-secret", now: NOW })).toBeNull();
  });

  it("expires after 30 days", async () => {
    const sessionId = newSessionId();
    const token = await buildSessionToken({ sessionId, secret: SECRET, issuedAt: NOW });
    expect(await verifySessionToken({ token, secret: SECRET, now: NOW + SESSION_TTL_MS - 1 })).not.toBeNull();
    expect(await verifySessionToken({ token, secret: SECRET, now: NOW + SESSION_TTL_MS + 1 })).toBeNull();
  });

  it("fails closed without a secret", async () => {
    const sessionId = newSessionId();
    expect(await buildSessionToken({ sessionId, secret: "" })).toBeNull();
    expect(await verifySessionToken({ token: "a.b.c", secret: "" })).toBeNull();
  });
});

describe("cookie headers", () => {
  it("marks the session cookie HttpOnly, Secure and SameSite=Lax", async () => {
    const header = await sessionCookieHeader({ sessionId: newSessionId(), secret: SECRET, issuedAt: NOW });
    expect(header).toContain(`${SESSION_COOKIE}=`);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Secure");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain(`Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
  });

  it("clears with Max-Age=0", () => {
    expect(clearSessionCookieHeader()).toContain("Max-Age=0");
  });
});

describe("newSessionId", () => {
  it("is 32 random bytes as hex and unique", () => {
    const a = newSessionId();
    const b = newSessionId();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe("future-dated cookies", () => {
  it("rejects an issue time beyond the allowed clock skew", async () => {
    const sessionId = newSessionId();
    const token = await buildSessionToken({ sessionId, secret: SECRET, issuedAt: NOW + SESSION_CLOCK_SKEW_MS + 5000 });
    expect(await verifySessionToken({ token, secret: SECRET, now: NOW })).toBeNull();
  });

  it("still accepts a small clock skew", async () => {
    const sessionId = newSessionId();
    const token = await buildSessionToken({ sessionId, secret: SECRET, issuedAt: NOW + 30_000 });
    expect(await verifySessionToken({ token, secret: SECRET, now: NOW })).not.toBeNull();
  });
});

describe("sessionIsValid", () => {
  const NOW2 = Date.parse("2026-12-21T12:00:00Z");

  it("accepts a live session", () => {
    expect(sessionIsValid({ data: { createdAt: NOW2 - 1000, expiresAt: NOW2 + 60_000 } }, NOW2)).toBe(true);
  });

  it("rejects an expired or missing expiry", () => {
    expect(sessionIsValid({ data: { expiresAt: NOW2 - 1 } }, NOW2)).toBe(false);
    expect(sessionIsValid({ data: {} }, NOW2)).toBe(false);
    expect(sessionIsValid({ data: { expiresAt: "soon" } }, NOW2)).toBe(false);
    expect(sessionIsValid(null, NOW2)).toBe(false);
  });

  it("rejects a future-dated creation time", () => {
    expect(sessionIsValid({ data: { createdAt: NOW2 + 5 * 60_000, expiresAt: NOW2 + 60_000 } }, NOW2)).toBe(false);
  });
});
