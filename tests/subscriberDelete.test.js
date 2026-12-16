import { describe, expect, it } from "vitest";
import { hasOrderHistory, subscriberDeleteTargets } from "@/lib/subscriberDelete";
import { readFileSync } from "node:fs";

describe("subscriberDeleteTargets", () => {
  it("collects email and phone from customer and subscriber docs", () => {
    const t = subscriberDeleteTargets(
      "01012345678",
      { Email: "A@Example.com", Phone: "01012345678" },
      { email: "a@example.com", phone: "01098765432" },
    );
    expect(t.emails).toEqual(["a@example.com"]);
    expect(t.phones.sort()).toEqual(["01012345678", "01098765432"]);
  });

  it("game-created customer: doc id is phone, Email/Phone fields", () => {
    // Shape written by /api/contact for a game subscriber.
    const t = subscriberDeleteTargets(
      "01012345678",
      { Email: "ai.micc26@gmail.com", Phone: "01012345678", subscriber_source: "game", gameScore: 3 },
      { email: "ai.micc26@gmail.com", phone: "01012345678", source: "game", gameScore: 3 },
    );
    expect(t.emails).toEqual(["ai.micc26@gmail.com"]);
    expect(t.phones).toEqual(["01012345678"]);
  });

  it("lowercase email/phone fields and orphan subscriber doc", () => {
    const t = subscriberDeleteTargets(
      "01012345678",
      { email: "A@Example.com", phone: "01012345678" },
      null,
    );
    expect(t.emails).toEqual(["a@example.com"]);
    const orphan = subscriberDeleteTargets(
      "a@example.com",
      null,
      { email: "a@example.com", phone: "01012345678" },
    );
    expect(orphan.emails).toEqual(["a@example.com"]);
    expect(orphan.phones).toEqual(["01012345678"]);
  });

  it("handles footer subscriber keyed by email with no phone", () => {
    const t = subscriberDeleteTargets("a@example.com", { Email: "a@example.com" }, null);
    expect(t.emails).toEqual(["a@example.com"]);
    expect(t.phones).toEqual([]);
  });
});

describe("hasOrderHistory", () => {
  it("protects customers with orders", () => {
    expect(hasOrderHistory({ "Total Orders": 2 })).toBe(true);
    expect(hasOrderHistory({ "Total Orders": 0 })).toBe(false);
    expect(hasOrderHistory(null)).toBe(false);
  });
});

describe("PR #197 review follow-ups", () => {
  it("status check does not share the CONTACT rate-limit budget", () => {
    const status = readFileSync("src/app/api/subscriber-game/status/route.js", "utf8");
    expect(status).toContain('"SUBSCRIBER_STATUS"');
    expect(status).not.toContain('"CONTACT"');
    const limits = readFileSync("src/lib/rateLimit.js", "utf8");
    expect(limits).toContain("SUBSCRIBER_STATUS:");
  });

  it("delete-subscribers processes the whole selection in batches", () => {
    const route = readFileSync(
      "src/app/api/admin/customers/delete-subscribers/route.js",
      "utf8",
    );
    expect(route).not.toContain("].slice(0, 50)");
    expect(route).toContain("start += 50");
    expect(route).toContain("deletedCount");
    expect(route).toContain("skippedCount");
  });

  it("orphan Subscribers are reachable by explicit email purge", () => {
    const route = readFileSync(
      "src/app/api/admin/customers/delete-subscribers/route.js",
      "utf8",
    );
    expect(route).toContain("explicitEmails");
    expect(route).toContain("SubscriberGamePhones");
    const page = readFileSync("src/app/admin/customers/page.js", "utf8");
    // Generic customer delete also purges subscription docs, and the
    // subscribers tab offers delete-by-email for orphans.
    expect(page).toContain("purgeEmails");
    expect(page).toContain("handlePurgeOrphan");
    expect(page).toContain("selections:");
  });
});
