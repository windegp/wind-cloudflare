// Tests for the subscriber basketball reward path:
// 1) the granted score comes from what the server recorded for the session,
//    never from the number the browser posts;
// 2) one session can be redeemed at most once, and a failure later in the
//    request does not burn the session before the subscriber record is written.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  setIfUnchanged: vi.fn(),
}));

vi.mock("@/lib/apiGuards", () => ({
  isSameOrigin: () => true,
  enforceRateLimit: async () => null,
  escapeHtml: (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])),
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: mocks.get,
  firestoreAdminSet: mocks.set,
  firestoreAdminSetIfUnchanged: mocks.setIfUnchanged,
}));

import { POST as contactPost } from "@/app/api/contact/route";
import { POST as shotPost } from "@/app/api/subscriber-game/shot/route";
import { GAME_SHOT_MIN_INTERVAL_MS } from "@/lib/subscriberGameSession";
import { isReleaseInBounds, simulateShot } from "@/lib/subscriberGameShot";

const SID = "123e4567-e89b-12d3-a456-426614174000";
const UPDATE_TIME = "2026-12-16T09:00:00.000000Z";
// نقاط إطلاق محسوبة من نفس مسار اللعبة: الواحدة العالية تدخل،
// والمنخفضة لا تصل للحلقة أصلاً.
const SCORING_SHOT = { x: 136, y: 220 };
const MISSING_SHOT = { x: 136, y: 300 };

const restValue = (value) =>
  typeof value === "number" ? { integerValue: String(value) } : { stringValue: value };

const sessionDoc = (data, updateTime = UPDATE_TIME) => ({
  name: `projects/p/databases/(default)/documents/SubscriberGameSessions/${SID}`,
  updateTime,
  fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, restValue(v)])),
});

const liveSession = (extra = {}) =>
  sessionDoc({ issuedAt: Date.now() - 6000, basePercent: 15, missPercent: 5, shots: 0, score: 0, ...extra });

const postJson = (path, body) =>
  new Request(`https://windeg.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", origin: "https://windeg.com" },
    body: JSON.stringify(body),
  });

const subscribe = (overrides = {}) =>
  contactPost(
    postJson("/api/contact", {
      type: "subscribe",
      source: "game",
      email: "player@example.com",
      phone: "01012345678",
      gameScore: 3,
      gameSessionId: SID,
      website: "",
      ...overrides,
    }),
  );

const writesTo = (collection) => mocks.set.mock.calls.filter((call) => call[0] === collection);
const subscriberWrite = (email = "player@example.com") =>
  writesTo("Subscribers").find((call) => call[1] === email)?.[2];

describe("score comes from the server, not from the posted body", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.set.mockReset();
    mocks.setIfUnchanged.mockReset();
    mocks.set.mockResolvedValue({ ok: true });
    mocks.setIfUnchanged.mockResolvedValue({ ok: true, updateTime: "2026-12-16T09:00:05.000000Z" });
  });

  it("a scripted gameScore 3 on a session with no recorded basket is stored as 0", async () => {
    mocks.get.mockImplementation(async (collection) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession({ shots: 3, score: 0 });
      return null;
    });

    const res = await subscribe({ gameScore: 3 });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.gameScore).toBe(0);
    expect(subscriberWrite().gameScore).toBe(0);
  });

  it("the recorded score wins over the posted one (server 1, body 3)", async () => {
    mocks.get.mockImplementation(async (collection) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession({ shots: 3, score: 1 });
      return null;
    });

    const res = await subscribe({ gameScore: 3 });
    const body = await res.json();

    expect(body.gameScore).toBe(1);
    expect(subscriberWrite().gameScore).toBe(1);
    expect(writesTo("Customers")[0][2].gameScore).toBe(1);
  });

  it("the notification email shows the recorded score", async () => {
    mocks.get.mockImplementation(async (collection) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession({ shots: 3, score: 2 });
      return null;
    });
    process.env.RESEND_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true });

    const res = await subscribe({ gameScore: 3 });

    expect(res.status).toBe(200);
    const sent = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(sent.html).toContain("2 من 3");
    expect(sent.html).not.toContain("3 من 3");
    delete process.env.RESEND_API_KEY;
    fetchSpy.mockRestore();
  });

  it("a session that recorded nothing still subscribes at the miss score", async () => {
    mocks.get.mockImplementation(async (collection) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession();
      return null;
    });

    const body = await (await subscribe({ gameScore: 3 })).json();
    expect(body.gameScore).toBe(0);
  });
});

describe("session redemption is atomic", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.set.mockReset();
    mocks.setIfUnchanged.mockReset();
    mocks.set.mockResolvedValue({ ok: true });
  });

  it("claims the session with the version it read, not a blind write", async () => {
    mocks.get.mockImplementation(async (collection) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession({ shots: 3, score: 2 });
      return null;
    });
    mocks.setIfUnchanged.mockResolvedValue({ ok: true, updateTime: "2026-12-16T09:00:05.000000Z" });

    await subscribe();

    const claim = mocks.setIfUnchanged.mock.calls[0];
    expect(claim[0]).toBe("SubscriberGameSessions");
    expect(claim[1]).toBe(SID);
    expect(claim[2]).toMatchObject({ email: "player@example.com" });
    expect(claim[3]).toBe(UPDATE_TIME);
    // ولا كتابة usedAt عمياء بعدها.
    expect(writesTo("SubscriberGameSessions")).toEqual([]);
  });

  it("the second redemption of the same session is rejected and writes nothing", async () => {
    mocks.get.mockImplementation(async (collection, docId) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession({ shots: 3, score: 3 });
      return null;
    });
    // المتصدر بيكسب الحجز، والتاني بيلاقي النسخة اتغيّرت (FAILED_PRECONDITION).
    mocks.setIfUnchanged
      .mockResolvedValueOnce({ ok: true, updateTime: "2026-12-16T09:00:05.000000Z" })
      .mockResolvedValueOnce({ ok: false, reason: "conflict" });

    const first = await subscribe({ email: "first@example.com" });
    const second = await subscribe({ email: "second@example.com", phone: "01098765432" });
    const secondBody = await second.json();

    expect(first.status).toBe(200);
    expect(second.status).toBe(400);
    expect(secondBody.ok).toBe(false);
    expect(subscriberWrite("first@example.com").gameScore).toBe(3);
    expect(subscriberWrite("second@example.com")).toBeUndefined();
    expect(writesTo("Customers").map((call) => call[1])).toEqual(["01012345678"]);
  });

  it("a failed subscriber write releases the session instead of burning it", async () => {
    mocks.get.mockImplementation(async (collection) => {
      if (collection === "Subscribers") return null;
      if (collection === "SubscriberGameSessions") return liveSession({ shots: 3, score: 3 });
      return null;
    });
    mocks.setIfUnchanged.mockResolvedValue({ ok: true, updateTime: "2026-12-16T09:00:05.000000Z" });
    mocks.set.mockImplementation(async (collection) => {
      if (collection === "Subscribers") throw new Error("firestore down");
      return { ok: true };
    });

    const res = await subscribe();
    expect(res.status).toBe(502);

    const release = writesTo("SubscriberGameSessions").at(-1);
    expect(release[1]).toBe(SID);
    expect(release[2]).toMatchObject({ usedAt: null });
  });
});

describe("shot recording", () => {
  const shot = (body) => shotPost(postJson("/api/subscriber-game/shot", body));

  beforeEach(() => {
    mocks.get.mockReset();
    mocks.set.mockReset();
    mocks.setIfUnchanged.mockReset();
    mocks.set.mockResolvedValue({ ok: true });
    mocks.setIfUnchanged.mockResolvedValue({ ok: true, updateTime: "2026-12-16T09:00:05.000000Z" });
  });

  it("replays the launch point and records a basket the server decided", async () => {
    mocks.get.mockImplementation(async (collection) => (collection === "SubscriberGameSessions" ? liveSession() : null));

    const res = await shot({ sessionId: SID, index: 0, ...SCORING_SHOT });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, hit: true, score: 1, shots: 1 });
    expect(mocks.setIfUnchanged.mock.calls[0][2]).toMatchObject({ shots: 1, score: 1, shot1: "136.0,220.0,1" });
  });

  it("a shot that never reaches the hoop does not add a basket", async () => {
    mocks.get.mockImplementation(async (collection) => (collection === "SubscriberGameSessions" ? liveSession() : null));

    const body = await (await shot({ sessionId: SID, index: 0, ...MISSING_SHOT })).json();
    expect(body).toMatchObject({ ok: true, hit: false, score: 0, shots: 1 });
  });

  it("rejects a shot out of order, a repeat, or an impossible release point", async () => {
    mocks.get.mockImplementation(async (collection) =>
      collection === "SubscriberGameSessions" ? liveSession({ shots: 2, score: 1 }) : null);

    expect((await shot({ sessionId: SID, index: 0, ...SCORING_SHOT })).status).toBe(409);
    expect((await shot({ sessionId: SID, index: 2, x: 5, y: 220 })).status).toBe(400);
    expect((await shot({ sessionId: SID, index: 2, x: 136, y: 999 })).status).toBe(400);
    expect(mocks.setIfUnchanged).not.toHaveBeenCalled();
  });

  it("rejects shots fired faster than a real one", async () => {
    mocks.get.mockImplementation(async (collection) =>
      collection === "SubscriberGameSessions"
        ? liveSession({ shots: 1, score: 1, lastShotAt: Date.now() - Math.floor(GAME_SHOT_MIN_INTERVAL_MS / 2) })
        : null);

    expect((await shot({ sessionId: SID, index: 1, ...SCORING_SHOT })).status).toBe(429);
    expect(mocks.setIfUnchanged).not.toHaveBeenCalled();
  });

  it("rejects shots on a session that was already redeemed", async () => {
    mocks.get.mockImplementation(async (collection) =>
      collection === "SubscriberGameSessions" ? liveSession({ usedAt: Date.now() - 1000 }) : null);

    expect((await shot({ sessionId: SID, index: 0, ...SCORING_SHOT })).status).toBe(400);
  });
});

describe("shot replay matches the popup's own physics", () => {
  it("scores the drag that reaches the hoop and misses the short one", () => {
    expect(simulateShot(SCORING_SHOT).hit).toBe(true);
    expect(simulateShot(MISSING_SHOT).hit).toBe(false);
    expect(simulateShot({ x: 40, y: 160 }).hit).toBe(false);
  });

  it("is deterministic for the same release point", () => {
    expect(simulateShot(SCORING_SHOT)).toEqual(simulateShot(SCORING_SHOT));
  });

  it("only accepts release points the popup itself can produce", () => {
    expect(isReleaseInBounds(24, 150)).toBe(true);
    expect(isReleaseInBounds(248, 376)).toBe(true);
    expect(isReleaseInBounds(23, 200)).toBe(false);
    expect(isReleaseInBounds(136, 377)).toBe(false);
    expect(isReleaseInBounds(Number.NaN, 200)).toBe(false);
  });
});

describe("no client-chosen score survives anywhere in the path", () => {
  it("the popup reports each shot and /api/contact never reads the posted score", () => {
    const popup = readFileSync("src/components/SubscriberGamePopup.js", "utf8");
    expect(popup).toContain("/api/subscriber-game/shot");
    expect(popup).toContain("recordShot(shotX, shotY)");

    const contact = readFileSync("src/app/api/contact/route.js", "utf8");
    expect(contact).not.toContain("result.data.gameScore");
    expect(contact).toContain("sessionScore(");
  });

  it("the shot endpoint keeps its own rate-limit budget", () => {
    const rateLimit = readFileSync("src/lib/rateLimit.js", "utf8");
    expect(rateLimit).toContain("SUBSCRIBER_GAME_SHOT");
    const route = readFileSync("src/app/api/subscriber-game/shot/route.js", "utf8");
    expect(route).toContain('enforceRateLimit(request, "SUBSCRIBER_GAME_SHOT")');
  });
});
