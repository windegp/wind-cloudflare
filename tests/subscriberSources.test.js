import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ adminGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminGet: (...a) => m.adminGet(...a) }));

import { getSubscriberDiscountOffer } from "@/lib/serverCheckoutPricing";
import { buildSubscriptionEmail } from "@/lib/contactForm";

const promotions = {
  subscriberDiscount: { enabled: true, type: "percent", value: 10, firstOrderOnly: true },
  subscriberGame: { enabled: true, percent: 15, missPercent: 5, firstOrderOnly: true },
};

const subDoc = (fields) => ({
  fields: Object.fromEntries(
    Object.entries(fields).map(([k, v]) =>
      [k, typeof v === "number" ? { integerValue: String(v) } : { stringValue: v }]),
  ),
});

describe("discount activates per subscription source", () => {
  beforeEach(() => m.adminGet.mockReset());

  it("footer subscriber gets footer percent", async () => {
    m.adminGet.mockResolvedValue(subDoc({ source: "footer", status: "active" }));
    const offer = await getSubscriberDiscountOffer({
      promotions, email: "a@example.com", isFirstOrder: true,
    });
    expect(offer).toMatchObject({ type: "percent", value: 10 });
  });

  it("game/popup winner gets game percent, miss gets miss percent", async () => {
    m.adminGet.mockResolvedValue(subDoc({ source: "game", gameScore: 2, status: "active" }));
    expect(await getSubscriberDiscountOffer({
      promotions, email: "a@example.com", isFirstOrder: true,
    })).toMatchObject({ value: 15 });
    m.adminGet.mockResolvedValue(subDoc({ source: "game", gameScore: 0, status: "active" }));
    expect(await getSubscriberDiscountOffer({
      promotions, email: "a@example.com", isFirstOrder: true,
    })).toMatchObject({ value: 5 });
  });

  it("each source follows its own activation switch", async () => {
    m.adminGet.mockResolvedValue(subDoc({ source: "footer", status: "active" }));
    expect(await getSubscriberDiscountOffer({
      promotions: { ...promotions, subscriberDiscount: { ...promotions.subscriberDiscount, enabled: false } },
      email: "a@example.com", isFirstOrder: true,
    })).toBeNull();
    m.adminGet.mockResolvedValue(subDoc({ source: "game", gameScore: 1, status: "active" }));
    expect(await getSubscriberDiscountOffer({
      promotions: { ...promotions, subscriberDiscount: { ...promotions.subscriberDiscount, enabled: false } },
      email: "a@example.com", isFirstOrder: true,
    })).toMatchObject({ value: 15 });
  });
});

describe("notification email per source", () => {
  it("footer subscription email carries email", () => {
    const { subject, html } = buildSubscriptionEmail({ email: "a@example.com" });
    expect(subject).toContain("a@example.com");
    expect(html).toContain("a@example.com");
  });

  it("game/popup subscription email carries email, phone and score", () => {
    const { html } = buildSubscriptionEmail({
      email: "a@example.com", phone: "01012345678", source: "game", gameScore: 2,
    });
    expect(html).toContain("a@example.com");
    expect(html).toContain("01012345678");
    expect(html).toContain("أحرز 2 من 3");
  });
});
