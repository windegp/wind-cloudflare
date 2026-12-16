// Tests for the game-start rate limit: starting the basketball game must not
// spend the CONTACT budget that the subscription submit and the contact form
// share, because Egyptian mobile networks put many customers behind one IP.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// No KV binding: this is the in-memory fallback path, the one that decides
// whether a customer is blocked when the KV quota is gone.
vi.mock("@/lib/kv-cache", () => ({ getKV: async () => null }));

import { checkRateLimit } from "@/lib/rateLimit";

describe("game start has its own budget", () => {
  it("keeps letting the same shared mobile IP start past the CONTACT limit", async () => {
    const ip = "203.0.113.11";
    for (let i = 0; i < 20; i++) {
      expect((await checkRateLimit(ip, "SUBSCRIBER_GAME_START")).allowed).toBe(true);
    }
    // The same IP on CONTACT is blocked on its 6th request, which is what
    // used to stop a player from subscribing after playing.
    const contactIp = "203.0.113.12";
    for (let i = 0; i < 5; i++) {
      expect((await checkRateLimit(contactIp, "CONTACT")).allowed).toBe(true);
    }
    expect((await checkRateLimit(contactIp, "CONTACT")).allowed).toBe(false);
  });

  it("is still capped instead of being unlimited", async () => {
    const ip = "203.0.113.13";
    let allowed = 0;
    for (let i = 0; i < 200; i++) {
      if (!(await checkRateLimit(ip, "SUBSCRIBER_GAME_START")).allowed) break;
      allowed += 1;
    }
    expect(allowed).toBe(60);
  });

  it("does not spend the shot or status budgets either", async () => {
    const ip = "203.0.113.14";
    for (let i = 0; i < 40; i++) await checkRateLimit(ip, "SUBSCRIBER_GAME_START");
    // 40 starts used: shots (30) and status (120) still have their own room.
    expect((await checkRateLimit(ip, "SUBSCRIBER_GAME_SHOT")).allowed).toBe(true);
    expect((await checkRateLimit(ip, "SUBSCRIBER_STATUS")).allowed).toBe(true);
  });
});

describe("the start route uses its own limiter", () => {
  it("no longer shares the CONTACT counter", () => {
    const route = readFileSync("src/app/api/subscriber-game/start/route.js", "utf8");
    expect(route).toContain('enforceRateLimit(request, "SUBSCRIBER_GAME_START")');
    expect(route).not.toContain('"CONTACT"');
  });

  it("the subscription submit keeps the strict CONTACT limiter", () => {
    const contact = readFileSync("src/app/api/contact/route.js", "utf8");
    expect(contact).toContain('enforceRateLimit(request, "CONTACT")');
    const limits = readFileSync("src/lib/rateLimit.js", "utf8");
    expect(limits).toMatch(/SUBSCRIBER_GAME_START:\s*\{/);
    expect(limits).toContain("'SUBSCRIBER_GAME_START'");
  });
});
