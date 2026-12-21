import { describe, expect, it } from "vitest";
import {
  AUDIENCE_KEYS,
  GAME_PRIZE_KEYS,
  MAX_DURATION_DAYS,
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_KEYS,
  addReadId,
  audienceMatches,
  badgeText,
  clampEndToMax,
  defaultSchedule,
  formatNotificationTime,
  hideCleared,
  isLive,
  normalizeNotification,
  pruneReadIds,
  selectNotifications,
  sortNotifications,
  toPublicNotification,
  unreadCount,
  validateNotification,
} from "@/lib/notifications";

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-20T12:00:00.000Z");

function make(overrides = {}) {
  return {
    id: "n1",
    type: "offer",
    title: "خصم 20%",
    body: "على تشكيلة الشتاء",
    imageUrl: "",
    ctaLabel: "",
    ctaUrl: "",
    discountCode: "",
    audience: "all",
    startsAt: new Date(NOW - HOUR).toISOString(),
    endsAt: new Date(NOW + DAY).toISOString(),
    pinned: false,
    active: true,
    order: 100,
    game: null,
    createdAt: new Date(NOW - 2 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 2 * HOUR).toISOString(),
    ...overrides,
  };
}

describe("notification catalog", () => {
  it("has nine types, all unique, each with an Arabic label and colour", () => {
    expect(NOTIFICATION_TYPES).toHaveLength(9);
    expect(new Set(NOTIFICATION_TYPE_KEYS).size).toBe(9);
    for (const type of NOTIFICATION_TYPES) {
      expect(type.label.length).toBeGreaterThan(1);
      expect(type.icon.length).toBeGreaterThan(1);
      expect(type.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it("exposes the three audiences and four prize types", () => {
    expect(AUDIENCE_KEYS).toEqual(["all", "never_purchased", "has_order"]);
    expect(GAME_PRIZE_KEYS).toEqual(["percent", "fixed", "product", "product_discount"]);
  });
});

describe("validateNotification", () => {
  it("accepts a well-formed notification", () => {
    expect(validateNotification(make())).toBeNull();
  });

  it("rejects a missing title or body", () => {
    expect(validateNotification(make({ title: "  " }))).toBe("title_required");
    expect(validateNotification(make({ body: "" }))).toBe("body_required");
    expect(validateNotification(make({ title: "x".repeat(121) }))).toBe("title_too_long");
    expect(validateNotification(make({ body: "x".repeat(501) }))).toBe("body_too_long");
  });

  it("rejects unknown type or audience", () => {
    expect(validateNotification(make({ type: "spam" }))).toBe("invalid_type");
    expect(validateNotification(make({ audience: "vip" }))).toBe("invalid_audience");
  });

  it("requires endsAt after startsAt and caps the duration at 30 days", () => {
    const startsAt = new Date(NOW).toISOString();
    expect(validateNotification(make({ startsAt, endsAt: startsAt }))).toBe("invalid_dates");
    expect(validateNotification(make({
      startsAt,
      endsAt: new Date(NOW + 31 * DAY).toISOString(),
    }))).toBe("duration_too_long");
    expect(validateNotification(make({
      startsAt,
      endsAt: new Date(NOW + MAX_DURATION_DAYS * DAY).toISOString(),
    }))).toBeNull();
  });

  it("keeps the CTA label and URL together and blocks unsafe links", () => {
    expect(validateNotification(make({ ctaLabel: "شوف" }))).toBe("cta_url_required");
    expect(validateNotification(make({ ctaUrl: "/products" }))).toBe("cta_label_required");
    expect(validateNotification(make({ ctaLabel: "شوف", ctaUrl: "javascript:alert(1)" }))).toBe("invalid_cta_url");
    expect(validateNotification(make({ ctaLabel: "شوف", ctaUrl: "/collections/winter" }))).toBeNull();
    expect(validateNotification(make({ ctaLabel: "شوف", ctaUrl: "https://windeg.com/x" }))).toBeNull();
  });

  it("validates the discount code shape", () => {
    expect(validateNotification(make({ discountCode: "ab" }))).toBe("invalid_discount_code");
    expect(validateNotification(make({ discountCode: "WIND 20" }))).toBe("invalid_discount_code");
    expect(validateNotification(make({ discountCode: "wind20" }))).toBeNull();
  });

  it("requires game prize data for the game type only", () => {
    expect(validateNotification(make({ type: "game" }))).toBe("invalid_prize_type");
    expect(validateNotification(make({
      type: "game",
      game: { prizeType: "percent", value: 20, productId: "", durationDays: 7 },
    }))).toBeNull();
    expect(validateNotification(make({
      type: "game",
      game: { prizeType: "percent", value: 120, productId: "", durationDays: 7 },
    }))).toBe("invalid_prize_value");
    expect(validateNotification(make({
      type: "game",
      game: { prizeType: "product", value: 1, productId: "", durationDays: 7 },
    }))).toBe("prize_product_required");
    expect(validateNotification(make({
      type: "game",
      game: { prizeType: "fixed", value: 50, productId: "", durationDays: 0 },
    }))).toBe("invalid_prize_duration");
    // النوع غير اللعبة يتجاهل حقول اللعبة تمامًا
    expect(validateNotification(make({ type: "news", game: null }))).toBeNull();
  });

  it("rejects a bad order number or missing booleans", () => {
    expect(validateNotification(make({ order: -1 }))).toBe("invalid_order");
    expect(validateNotification(make({ order: 1.5 }))).toBe("invalid_order");
    expect(validateNotification(make({ active: "yes" }))).toBe("invalid_active");
    expect(validateNotification(make({ pinned: null }))).toBe("invalid_pinned");
  });
});

describe("isLive", () => {
  it("is false before the start, true inside, false at and after the end", () => {
    const n = make({
      startsAt: new Date(NOW - HOUR).toISOString(),
      endsAt: new Date(NOW + HOUR).toISOString(),
    });
    expect(isLive(n, NOW - 2 * HOUR)).toBe(false);
    expect(isLive(n, NOW - HOUR)).toBe(true);
    expect(isLive(n, NOW)).toBe(true);
    expect(isLive(n, NOW + HOUR)).toBe(false);
    expect(isLive(n, NOW + 2 * HOUR)).toBe(false);
  });

  it("is false when the notification is paused", () => {
    expect(isLive(make({ active: false }), NOW)).toBe(false);
  });

  it("treats a missing active flag as live (public payloads omit it)", () => {
    const { active, ...publicShape } = make();
    expect(active).toBe(true);
    expect(isLive(publicShape, NOW)).toBe(true);
    expect(isLive({ ...publicShape, active: false }, NOW)).toBe(false);
  });

  it("is false for broken dates", () => {
    expect(isLive(make({ startsAt: "" }), NOW)).toBe(false);
    expect(isLive(make({ endsAt: "not-a-date" }), NOW)).toBe(false);
  });
});

describe("audienceMatches", () => {
  it("shows «all» to everyone", () => {
    expect(audienceMatches(make({ audience: "all" }), true)).toBe(true);
    expect(audienceMatches(make({ audience: "all" }), false)).toBe(true);
  });

  it("splits «has_order» and «never_purchased» so nobody sees both", () => {
    const hasOrderOnly = make({ audience: "has_order" });
    const neverBought = make({ audience: "never_purchased" });
    expect(audienceMatches(hasOrderOnly, true)).toBe(true);
    expect(audienceMatches(hasOrderOnly, false)).toBe(false);
    expect(audienceMatches(neverBought, true)).toBe(false);
    expect(audienceMatches(neverBought, false)).toBe(true);
  });

  it("treats a missing or non-boolean flag as «never purchased»", () => {
    expect(audienceMatches(make({ audience: "has_order" }), undefined)).toBe(false);
    expect(audienceMatches(make({ audience: "never_purchased" }), undefined)).toBe(true);
    expect(audienceMatches(make({ audience: "has_order" }), "yes")).toBe(false);
  });
});

describe("sortNotifications", () => {
  it("puts pinned first, ordered by their own order value", () => {
    const list = [
      make({ id: "a", pinned: false, startsAt: new Date(NOW).toISOString() }),
      make({ id: "b", pinned: true, order: 20 }),
      make({ id: "c", pinned: true, order: 5 }),
    ];
    expect(sortNotifications(list).map((n) => n.id)).toEqual(["c", "b", "a"]);
  });

  it("orders the rest newest-first, then by creation time", () => {
    const list = [
      make({ id: "old", startsAt: new Date(NOW - 3 * HOUR).toISOString() }),
      make({ id: "new", startsAt: new Date(NOW - HOUR).toISOString() }),
      make({
        id: "tie-newer-created",
        startsAt: new Date(NOW - HOUR).toISOString(),
        createdAt: new Date(NOW).toISOString(),
      }),
    ];
    expect(sortNotifications(list).map((n) => n.id)).toEqual(["tie-newer-created", "new", "old"]);
  });

  it("does not mutate the input array", () => {
    const list = [make({ id: "a" }), make({ id: "b", pinned: true })];
    const copy = [...list];
    sortNotifications(list);
    expect(list).toEqual(copy);
  });
});

describe("selectNotifications", () => {
  const list = [
    make({ id: "live-all", audience: "all" }),
    make({ id: "live-has-order", audience: "has_order" }),
    make({ id: "live-never", audience: "never_purchased" }),
    make({ id: "expired", endsAt: new Date(NOW - HOUR).toISOString() }),
    make({ id: "scheduled", startsAt: new Date(NOW + HOUR).toISOString() }),
    make({ id: "paused", active: false }),
  ];

  it("returns only live items matching the visitor", () => {
    expect(selectNotifications(list, { hasOrder: true, now: NOW }).map((n) => n.id).sort())
      .toEqual(["live-all", "live-has-order"]);
    expect(selectNotifications(list, { hasOrder: false, now: NOW }).map((n) => n.id).sort())
      .toEqual(["live-all", "live-never"]);
  });

  it("drops expired, scheduled and paused items for every visitor", () => {
    const ids = selectNotifications(list, { hasOrder: true, now: NOW }).map((n) => n.id);
    expect(ids).not.toContain("expired");
    expect(ids).not.toContain("scheduled");
    expect(ids).not.toContain("paused");
  });
});

describe("toPublicNotification", () => {
  it("strips internal fields such as createdBy", () => {
    const pub = toPublicNotification(make({ createdBy: "admin-uid", extra: "x" }));
    expect(pub).not.toHaveProperty("createdBy");
    expect(pub).not.toHaveProperty("extra");
    expect(pub).not.toHaveProperty("createdAt");
    expect(pub.active).toBe(true);
    expect(isLive(pub, NOW)).toBe(true);
    expect(pub.id).toBe("n1");
    expect(pub.title).toBe("خصم 20%");
  });
});

describe("read state", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("counts unread items and caps the badge at 99+", () => {
    expect(unreadCount(items, [])).toBe(3);
    expect(unreadCount(items, ["a"])).toBe(2);
    expect(unreadCount(items, ["a", "b", "c"])).toBe(0);
    expect(badgeText(0)).toBe("");
    expect(badgeText(7)).toBe("7");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(150)).toBe("99+");
  });

  it("adds a read id once and never duplicates it", () => {
    const once = addReadId([], "a");
    expect(once).toEqual(["a"]);
    expect(addReadId(once, "a")).toBe(once);
    expect(addReadId(once, "b")).toEqual(["a", "b"]);
  });

  it("prunes read ids that are no longer in the list", () => {
    expect(pruneReadIds(["a", "gone"], items)).toEqual(["a"]);
  });

  it("hides cleared notifications locally", () => {
    expect(hideCleared(items, ["b"]).map((n) => n.id)).toEqual(["a", "c"]);
    expect(hideCleared(items, [])).toHaveLength(3);
  });
});

describe("schedule helpers", () => {
  it("defaults to seven days and clamps to thirty", () => {
    const { startsAt, endsAt } = defaultSchedule(NOW);
    expect(Date.parse(endsAt) - Date.parse(startsAt)).toBe(7 * DAY);
    const tooFar = new Date(NOW + 60 * DAY).toISOString();
    expect(Date.parse(clampEndToMax(new Date(NOW).toISOString(), tooFar)))
      .toBe(NOW + MAX_DURATION_DAYS * DAY);
    expect(clampEndToMax(new Date(NOW).toISOString(), new Date(NOW + DAY).toISOString()))
      .toBe(new Date(NOW + DAY).toISOString());
  });
});

describe("formatNotificationTime", () => {
  it("formats recent times in formal Arabic", () => {
    expect(formatNotificationTime(new Date(NOW - 30000).toISOString(), NOW)).toBe("الآن");
    expect(formatNotificationTime(new Date(NOW - 60000).toISOString(), NOW)).toBe("منذ دقيقة");
    expect(formatNotificationTime(new Date(NOW - 2 * 60000).toISOString(), NOW)).toBe("منذ دقيقتين");
    expect(formatNotificationTime(new Date(NOW - 5 * 60000).toISOString(), NOW)).toBe("منذ 5 دقائق");
    expect(formatNotificationTime(new Date(NOW - 11 * 60000).toISOString(), NOW)).toBe("منذ 11 دقيقة");
    expect(formatNotificationTime(new Date(NOW - HOUR).toISOString(), NOW)).toBe("منذ ساعة");
    expect(formatNotificationTime(new Date(NOW - 2 * HOUR).toISOString(), NOW)).toBe("منذ ساعتين");
    expect(formatNotificationTime(new Date(NOW - 3 * HOUR).toISOString(), NOW)).toBe("منذ 3 ساعات");
    expect(formatNotificationTime(new Date(NOW - DAY).toISOString(), NOW)).toBe("أمس");
    expect(formatNotificationTime(new Date(NOW - 2 * DAY).toISOString(), NOW)).toBe("منذ يومين");
    expect(formatNotificationTime(new Date(NOW - 4 * DAY).toISOString(), NOW)).toBe("منذ 4 أيام");
    expect(formatNotificationTime("", NOW)).toBe("");
  });
});

describe("normalizeNotification", () => {
  it("fills safe defaults for missing or unknown values", () => {
    const n = normalizeNotification({ id: "x", type: "unknown", audience: "vip", order: "7" });
    expect(n.type).toBe("news");
    expect(n.audience).toBe("all");
    expect(n.order).toBe(100);
    expect(n.active).toBe(true);
    expect(n.pinned).toBe(false);
    expect(n.discountCode).toBe("");
    expect(n.game).toBeNull();
  });

  it("uppercases the discount code and keeps game data for the game type", () => {
    const n = normalizeNotification({
      type: "game",
      discountCode: "wind20",
      game: { prizeType: "fixed", value: 50, durationDays: 3 },
    });
    expect(n.discountCode).toBe("WIND20");
    expect(n.game).toEqual({ prizeType: "fixed", value: 50, productId: "", durationDays: 3 });
  });
});
