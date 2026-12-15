import { describe, expect, it } from "vitest";
import {
  GAME_DISMISS_COOLDOWN_MS,
  normalizeEgyptPhone,
  normalizeGameSettings,
  percentForScore,
  shouldShowGame,
} from "@/lib/subscriberGame";
import { validateSubscription } from "@/lib/contactForm";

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
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "01012345678", gameScore: 2 }))
      .toMatchObject({ ok: true, data: { email: "a@b.com", phone: "01012345678", gameScore: 2 } });
    expect(validateSubscription({ email: "a@b.com", source: "game", gameScore: 2 }).ok).toBe(false);
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "123", gameScore: 2 }).ok).toBe(false);
    expect(validateSubscription({ email: "a@b.com", source: "game", phone: "01012345678", gameScore: 9 }).ok).toBe(false);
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
