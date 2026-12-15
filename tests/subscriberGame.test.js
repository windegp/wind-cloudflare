import { describe, expect, it } from "vitest";
import {
  GAME_DISMISS_COOLDOWN_MS,
  normalizeEgyptPhone,
  normalizeGameSettings,
  percentForScore,
  shouldShowGame,
} from "@/lib/subscriberGame";
import { validateSubscription } from "@/lib/contactForm";
import {
  GAME_SESSION_MAX_AGE_MS,
  GAME_SESSION_MIN_AGE_MS,
  parseFirestoreDocDeep,
  validateGameSession,
} from "@/lib/subscriberGameSession";

const SESSION_ID = "123e4567-e89b-12d3-a456-426614174000";

const promos = (game) => ({
  subscriberDiscount: { enabled: true, type: "percent", value: 15 },
  ...(game ? { subscriberGame: game } : {}),
});

describe("subscriber game settings", () => {
  it("defaults on with 5% miss case when subscriber discount is on", () => {
    expect(normalizeGameSettings(promos())).toMatchObject({ enabled: true, basePercent: 15, missPercent: 5 });
  });
  it("admin can disable and set the custom miss percent", () => {
    expect(normalizeGameSettings(promos({ enabled: false })).enabled).toBe(false);
    expect(normalizeGameSettings(promos({ missPercent: 7 })).missPercent).toBe(7);
  });
  it("off when subscriber discount is off or fixed", () => {
    expect(normalizeGameSettings({}).enabled).toBe(false);
    expect(normalizeGameSettings({ subscriberDiscount: { enabled: true, type: "fixed", value: 50 } }).enabled).toBe(false);
  });
});

describe("percentForScore", () => {
  const cfg = { basePercent: 15, missPercent: 5 };
  it("3 baskets = full existing percent, 0 = custom miss percent", () => {
    expect(percentForScore(3, cfg)).toBe(15);
    expect(percentForScore(0, cfg)).toBe(5);
    expect(percentForScore(2, cfg)).toBe(12);
    expect(percentForScore(1, cfg)).toBe(8);
  });
  it("never below miss or above base", () => {
    expect(percentForScore(1, { basePercent: 10, missPercent: 9 })).toBe(9);
    expect(percentForScore(9, cfg)).toBe(15);
  });
});

describe("shouldShowGame", () => {
  const now = 1_000_000_000_000;
  it("shows first time, hides for subscribers and during cooldown", () => {
    expect(shouldShowGame(null, now)).toBe(true);
    expect(shouldShowGame({ subscribed: true }, now)).toBe(false);
    expect(shouldShowGame({ dismissedAt: now - 1000 }, now)).toBe(false);
    expect(shouldShowGame({ dismissedAt: now - GAME_DISMISS_COOLDOWN_MS - 1 }, now)).toBe(true);
  });
});

describe("game subscription validation", () => {
  it("requires email, Egyptian phone and a valid score", () => {
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "01012345678", gameScore: 2, gameSessionId: SESSION_ID }))
      .toMatchObject({ ok: true, data: { email: "a@b.com", phone: "01012345678", gameScore: 2 } });
    expect(validateSubscription({ email: "a@b.com", source: "game", gameScore: 2 }).ok).toBe(false);
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "123", gameScore: 2 }).ok).toBe(false);
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "01012345678", gameScore: 9, gameSessionId: SESSION_ID }).ok).toBe(false);
    // نتيجة بلا جلسة سيرفر مرفوضة
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "01012345678", gameScore: 3 }).ok).toBe(false);
  });
  it("footer subscription stays email-only", () => {
    expect(validateSubscription({ email: "a@b.com" })).toMatchObject({ ok: true, data: { email: "a@b.com" } });
  });
  it("normalizes +20 and Arabic digits", () => {
    expect(normalizeEgyptPhone("+201012345678")).toBe("01012345678");
    expect(normalizeEgyptPhone("٠١٠١٢٣٤٥٦٧٨")).toBe("01012345678");
    expect(normalizeEgyptPhone("010123")).toBeNull();
  });
});

describe("game session verification", () => {
  const now = 1_000_000_000_000;
  it("accepts an unused session after a plausible play duration", () => {
    expect(validateGameSession({ issuedAt: now - GAME_SESSION_MIN_AGE_MS }, now).ok).toBe(true);
  });
  it("rejects missing, used, too-fast and expired sessions", () => {
    expect(validateGameSession(null, now).ok).toBe(false);
    expect(validateGameSession({ issuedAt: now - 10000, usedAt: now - 1000 }, now).ok).toBe(false);
    expect(validateGameSession({ issuedAt: now - 100 }, now).ok).toBe(false);
    expect(validateGameSession({ issuedAt: now - GAME_SESSION_MAX_AGE_MS - 1 }, now).ok).toBe(false);
  });
  it("parses nested promotions settings from Firestore REST", () => {
    const doc = { fields: { promotions: { mapValue: { fields: {
      subscriberDiscount: { mapValue: { fields: {
        enabled: { booleanValue: true }, type: { stringValue: "percent" }, value: { integerValue: "15" },
      } } },
      subscriberGame: { mapValue: { fields: { missPercent: { integerValue: "5" } } } },
    } } } } };
    expect(parseFirestoreDocDeep(doc).promotions.subscriberDiscount.value).toBe(15);
    expect(parseFirestoreDocDeep(doc).promotions.subscriberGame.missPercent).toBe(5);
  });
});
