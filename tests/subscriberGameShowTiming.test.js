import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GAME_QUIET_MS,
  GAME_SHOW_DELAY_MS,
  GAME_SHOW_MAX_DELAY_MS,
  gameShowDecision,
} from "@/lib/subscriberGame";

// النافذة تُفتح على أول سكون بعد ٦ ثواني، وبحد أقصى ١٢ ثانية. الفتح فوق
// ضغطة العميل بيبلعها: الضغطة تقع على طبقة النافذة فلا يحدث شيء.
describe("gameShowDecision", () => {
  const armedAt = 1000;

  it("opens right away when the visitor has not interacted", () => {
    expect(gameShowDecision(armedAt + GAME_SHOW_DELAY_MS, armedAt, 0)).toBe(0);
  });

  it("opens right away once the visitor has been quiet long enough", () => {
    const now = armedAt + GAME_SHOW_DELAY_MS;
    expect(gameShowDecision(now, armedAt, now - GAME_QUIET_MS)).toBe(0);
    expect(gameShowDecision(now, armedAt, now - GAME_QUIET_MS - 500)).toBe(0);
  });

  it("waits out the remaining quiet time after a click", () => {
    const now = armedAt + GAME_SHOW_DELAY_MS;
    expect(gameShowDecision(now, armedAt, now - 500)).toBe(GAME_QUIET_MS - 500);
    expect(gameShowDecision(now, armedAt, now - 1400)).toBe(GAME_QUIET_MS - 1400);
  });

  it("never waits past the maximum delay, even while the visitor keeps clicking", () => {
    const now = armedAt + GAME_SHOW_MAX_DELAY_MS;
    expect(gameShowDecision(now, armedAt, now - 10)).toBe(0);
    expect(gameShowDecision(now + 5000, armedAt, now + 4990)).toBe(0);
  });

  it("clamps the wait so it cannot run past the maximum delay", () => {
    const now = armedAt + GAME_SHOW_MAX_DELAY_MS - 200;
    expect(gameShowDecision(now, armedAt, now)).toBe(200);
  });

  it("always asks for a real wait when the visitor is interacting", () => {
    const now = armedAt + GAME_SHOW_DELAY_MS;
    expect(gameShowDecision(now, armedAt, now)).toBeGreaterThan(0);
  });
});

describe("the popup opens on a quiet moment, not under a click", () => {
  const popup = readFileSync("src/components/SubscriberGamePopup.js", "utf8");

  it("uses the shared decision instead of a bare 6s timer", () => {
    expect(popup).toContain("gameShowDecision(Date.now(), armedAt, lastInteractionAt)");
    expect(popup).toContain("arm(GAME_SHOW_DELAY_MS)");
    expect(popup).not.toContain("setTimeout(() => setVisible(true), 6000)");
  });

  it("watches the interactions that can be covered by the overlay", () => {
    expect(popup).toContain('["pointerdown", "keydown", "wheel", "touchstart"]');
  });

  it("removes its listeners and its timer when the page changes", () => {
    expect(popup).toContain("clearTimeout(timer)");
    expect(popup).toContain("window.removeEventListener(name, markInteraction, { capture: true })");
  });

  it("mounts the overlay only while the game is actually open", () => {
    expect(popup).toContain("if (!visible) return null;");
    expect(popup).toContain('className="sg-overlay"');
  });
});
