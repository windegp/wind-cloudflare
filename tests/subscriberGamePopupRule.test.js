import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GAME_BLOCK_DAYS,
  GAME_BLOCK_MS,
  GAME_CART_IDLE_MS,
  GAME_HARD_SHOW_MS,
  GAME_MAX_IMPRESSIONS,
  GAME_QUIET_MS,
  GAME_SHOW_DELAY_MS,
  gameIntentReached,
  gameShowGate,
  gameViewCycle,
  normalizeGameViews,
  recordGameDismissal,
  recordGameImpression,
} from "@/lib/subscriberGame";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_800_000_000_000; // لحظة ثابتة للاختبار

const gate = (views, extra = {}) =>
  gameShowGate({ views, now: T0, cartReady: true, ...extra });

describe("ثلاث مرات ظهور ثم حجب ٣٠ يوماً", () => {
  it("counts impressions and dismissals in separate fields", () => {
    let v = recordGameImpression({}, T0);
    expect(normalizeGameViews(v)).toMatchObject({ impressions: 1, dismissals: 0 });
    v = recordGameDismissal(v, T0 + 1000);
    expect(normalizeGameViews(v)).toMatchObject({ impressions: 1, dismissals: 1 });
  });

  it("allows the first three impressions, one per visit", () => {
    let v = {};
    for (let i = 0; i < GAME_MAX_IMPRESSIONS; i++) {
      const before = gate(v, { shownThisVisit: false });
      expect(before.allowed).toBe(true);
      v = recordGameImpression(v, T0 + i * 1000);
      v = recordGameDismissal(v, T0 + i * 1000 + 500);
    }
    expect(v.impressions).toBe(GAME_MAX_IMPRESSIONS);
    expect(v.dismissals).toBe(GAME_MAX_IMPRESSIONS);
  });

  it("blocks for 30 days after the third dismissal", () => {
    let v = {};
    for (let i = 0; i < GAME_MAX_IMPRESSIONS; i++) {
      v = recordGameImpression(v, T0 + i * 1000);
      v = recordGameDismissal(v, T0 + i * 1000 + 500);
    }
    expect(v.blockedUntil).toBe(T0 + 2000 + 500 + GAME_BLOCK_MS);
    expect(GAME_BLOCK_DAYS).toBe(30);

    const during = gameShowGate({ views: v, now: T0 + 10 * DAY });
    expect(during.allowed).toBe(false);
    expect(during.reason).toBe("blocked");
    expect(during.until).toBe(v.blockedUntil);

    const lastMinute = gameShowGate({ views: v, now: v.blockedUntil - 60 * 1000 });
    expect(lastMinute.allowed).toBe(false);

    const after = gameShowGate({ views: v, now: v.blockedUntil + 1000 });
    expect(after.allowed).toBe(true);
  });

  it("starts a fresh cycle after the block expires", () => {
    const blocked = { impressions: 3, dismissals: 3, blockedUntil: T0 - 1000 };
    expect(gameViewCycle(blocked, T0)).toMatchObject({ impressions: 0, dismissals: 0, blockedUntil: 0 });
    expect(gameShowGate({ views: blocked, now: T0 }).allowed).toBe(true);
  });
});

describe("لا تظهر أبداً للمشترك", () => {
  it("never for a subscriber", () => {
    expect(gate({}, { subscribed: true })).toMatchObject({ allowed: false, reason: "subscribed" });
    expect(gate({ impressions: 1, dismissals: 1 }, { subscribed: true }).allowed).toBe(false);
  });
});

describe("الريلود لا يستهلك ظهوراً", () => {
  it("shows once per visit and stays hidden after a reload", () => {
    const afterOne = recordGameImpression({}, T0);
    // نفس الزيارة بعد ريلود: sessionStorage ما زال يحمل علامة العرض
    expect(gameShowGate({ views: afterOne, now: T0 + 5000, shownThisVisit: true }))
      .toMatchObject({ allowed: false, reason: "visit" });
    expect(afterOne.impressions).toBe(1);
    // زيارة جديدة: تظهر تاني، والعدد يزيد مرة واحدة فقط
    expect(gameShowGate({ views: afterOne, now: T0 + DAY, shownThisVisit: false }).allowed).toBe(true);
    expect(recordGameImpression(afterOne, T0 + DAY).impressions).toBe(2);
  });
});

describe("لحظة الظهور", () => {
  it("opens on exit intent immediately", () => {
    expect(gameIntentReached({ exitIntent: true, dwellMs: 0, quietMs: 0 })).toBe(true);
    expect(gameIntentReached({ exitIntent: true, dwellMs: 1000, quietMs: 0 })).toBe(true);
  });

  it("opens after 5 seconds once the visitor has been quiet for half a second", () => {
    expect(gameIntentReached({ dwellMs: GAME_SHOW_DELAY_MS, quietMs: GAME_QUIET_MS })).toBe(true);
    expect(GAME_SHOW_DELAY_MS).toBe(5000);
    expect(GAME_QUIET_MS).toBe(500);
  });

  it("never opens before 5 seconds, however quiet the visitor is", () => {
    expect(gameIntentReached({ dwellMs: GAME_SHOW_DELAY_MS - 1, quietMs: 10000 })).toBe(false);
  });

  it("never opens under a click: a 5s attempt waits for half a second of quiet", () => {
    expect(gameIntentReached({ dwellMs: GAME_SHOW_DELAY_MS, quietMs: GAME_QUIET_MS - 1 })).toBe(false);
    expect(gameIntentReached({ dwellMs: GAME_SHOW_DELAY_MS + 200, quietMs: GAME_QUIET_MS })).toBe(true);
  });

  it("still opens at 15s for a visitor who never goes quiet", () => {
    expect(gameIntentReached({ dwellMs: GAME_HARD_SHOW_MS, quietMs: 0 })).toBe(true);
    expect(gameIntentReached({ dwellMs: GAME_HARD_SHOW_MS - 1, quietMs: 0 })).toBe(false);
    expect(GAME_HARD_SHOW_MS).toBe(15000);
  });

  it("with an item in the cart: only after two minutes of idleness", () => {
    expect(gameIntentReached({ cartHasItems: true, dwellMs: 60000, quietMs: GAME_CART_IDLE_MS - 1 })).toBe(false);
    expect(gameIntentReached({ cartHasItems: true, dwellMs: 60000, quietMs: GAME_CART_IDLE_MS })).toBe(true);
    expect(GAME_CART_IDLE_MS).toBe(120000);
  });

  it("with an item in the cart: exit intent opens it immediately", () => {
    expect(gameIntentReached({ cartHasItems: true, exitIntent: true, dwellMs: 8000, quietMs: 0 })).toBe(true);
    expect(gameIntentReached({ cartHasItems: true, exitIntent: true, dwellMs: 0, quietMs: 0 })).toBe(true);
  });
});

describe("المكوّن يطبّق القاعدة", () => {
  const popup = readFileSync("src/components/SubscriberGamePopup.js", "utf8");

  it("counts an impression only when it actually shows the popup", () => {
    const shows = popup.match(/recordGameImpression\(/g) || [];
    expect(shows.length).toBe(1);
    expect(popup).toContain("const showGame = () => {");
    expect(popup).toContain("setVisible(true)");
  });

  it("counts a dismissal only on close without subscribing", () => {
    expect(popup).toContain("if (!done) saveViews(recordGameDismissal(getViews(), Date.now()))");
  });

  it("gates on subscription and per-visit state, and passes the cart into the timing", () => {
    expect(popup).toContain("gameShowGate({");
    expect(popup).toContain("subscribed: hasSubscribedMarker()");
    expect(popup).toContain("cartHasItems");
    expect(popup).toContain('pathname?.startsWith("/checkout")');
  });

  it("has no fixed 6s timer left", () => {
    expect(popup).not.toContain("setTimeout(() => setVisible(true), 6000)");
    expect(popup).toContain("gameIntentReached({");
  });
});
