import { describe, expect, it } from "vitest";
import {
  isExistingSubscriber,
  markerKind,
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
  it("independent of footer subscription: on only when explicitly enabled in admin", () => {
    expect(normalizeGameSettings(promos()).enabled).toBe(false);
    expect(normalizeGameSettings(promos({ enabled: true, percent: 10 })))
      .toMatchObject({ enabled: true, percent: 10, basePercent: 10, missPercent: 5 });
    // اللعبة تعمل واشتراك الفوتر متوقف، والعكس لا يشغّلها.
    expect(normalizeGameSettings({
      subscriberDiscount: { enabled: false, type: "percent", value: 15 },
      subscriberGame: { enabled: true, percent: 10, missPercent: 5 },
    }).enabled).toBe(true);
    expect(normalizeGameSettings(promos({ enabled: false, percent: 10 })).enabled).toBe(false);
  });
  it("admin sets the single win percent and the miss percent", () => {
    expect(normalizeGameSettings(promos({ enabled: true, percent: 10, missPercent: 7 })))
      .toMatchObject({ percent: 10, missPercent: 7 });
    expect(normalizeGameSettings(promos({ enabled: true, percent: 10, missPercent: 20 })).missPercent).toBe(10);
  });
  it("no win percent of its own = off, whatever other discounts say", () => {
    expect(normalizeGameSettings(promos({ enabled: true })).enabled).toBe(false);
    expect(normalizeGameSettings({}).enabled).toBe(false);
  });
});

describe("percentForScore", () => {
  const cfg = { percent: 15, missPercent: 5 };
  it("any basket = the single fixed percent; no baskets = miss percent", () => {
    expect(percentForScore(1, cfg)).toBe(15);
    expect(percentForScore(2, cfg)).toBe(15);
    expect(percentForScore(3, cfg)).toBe(15);
    expect(percentForScore(0, cfg)).toBe(5);
  });
  it("never above the fixed percent", () => {
    expect(percentForScore(9, cfg)).toBe(15);
    expect(percentForScore(0, { percent: 10, missPercent: 9 })).toBe(9);
  });
});

describe("shouldShowGame", () => {
  it("shows first time and next visit if not registered, never for subscribers", () => {
    expect(shouldShowGame(null)).toBe(true);
    expect(shouldShowGame({ subscribed: true })).toBe(false);
    // أغلقها دون تسجيل: تظهر في الزيارة التالية على طول، لا تهدئة 14 يوماً.
    expect(shouldShowGame({ dismissedAt: Date.now() })).toBe(true);
  });
  it("existing subscriber gets no second discount", () => {
    expect(isExistingSubscriber({ email: "a@b.com", source: "game", gameScore: 2 })).toBe(true);
    expect(isExistingSubscriber({ email: "a@b.com", source: "footer" })).toBe(true);
    expect(isExistingSubscriber({ email: "a@b.com", status: "unsubscribed" })).toBe(false);
    expect(isExistingSubscriber(null)).toBe(false);
    expect(isExistingSubscriber({})).toBe(false);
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
    expect(normalizeEgyptPhone("+20 01012345678")).toBe("01012345678");
    expect(normalizeEgyptPhone("00201012345678")).toBe("01012345678");
    expect(normalizeEgyptPhone("0020 010 1234 5678")).toBe("01012345678");
    expect(normalizeEgyptPhone("201012345678")).toBe("01012345678");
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

describe("markerKind", () => {
  it("email marker carries normalized email for deletion check", () => {
    expect(markerKind({ subscribed: true, subscribedEmail: " A@B.com " }, true))
      .toEqual({ kind: "email", email: "a@b.com" });
  });
  it("legacy marker without email (localStorage or cookie only)", () => {
    expect(markerKind({ subscribed: true }, false).kind).toBe("legacy");
    expect(markerKind(null, true).kind).toBe("legacy");
    expect(markerKind({ subscribed: true, subscribedEmail: "" }, true).kind).toBe("legacy");
  });
  it("no marker", () => {
    expect(markerKind(null, false).kind).toBe("none");
    expect(markerKind({ dismissedAt: 1 }, false).kind).toBe("none");
  });
});
