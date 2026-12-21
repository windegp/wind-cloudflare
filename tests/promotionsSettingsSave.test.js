import { describe, expect, it } from "vitest";
import {
  validatePromotionsSettings,
  buildPromotionsSettings,
  buildPromotionsSettingsPatch,
  compareSavedSettings,
  describeSettingsSaveFailure,
  describeBlockedSave,
} from "@/lib/promotionsSettingsSave";

const baseState = {
  shippingCost: "70",
  freeShippingThreshold: "0",
  firstOrderEnabled: false,
  firstOrderDiscount: "20",
  nextOrderEnabled: true,
  nextOrderPercent: "10",
  subEnabled: false,
  subName: "خصم المشتركين",
  subType: "percent",
  subValue: "15",
  subFirstOnly: false,
  gameEnabled: true,
  gamePercent: "10",
  gameMissPercent: "5",
  gameFirstOnly: false,
  nlTitle: "اشترك واحصل على خصم 10%",
  nlSubtitle: "على أول طلب",
};

describe("validatePromotionsSettings", () => {
  it("passes a valid form", () => {
    expect(validatePromotionsSettings(baseState)).toEqual({ ok: true });
  });

  it("names the field that blocks the save", () => {
    const cases = [
      [{ shippingCost: "-1" }, "shippingCost", "تكلفة الشحن"],
      [{ freeShippingThreshold: "-5" }, "freeShippingThreshold", "الحد الأدنى للشحن المجاني"],
      [{ firstOrderEnabled: true, firstOrderDiscount: "0" }, "firstOrderDiscount", "نسبة خصم الطلب الأول"],
      [{ gamePercent: "0" }, "gamePercent", "نسبة خصم اللعبة"],
      [{ gameMissPercent: "20" }, "gameMissPercent", "نسبة عدم الإحراز"],
      [{ subEnabled: true, subValue: "0" }, "subValue", "قيمة خصم المشتركين"],
      [{ subEnabled: true, subName: "  " }, "subName", "اسم خصم المشتركين"],
    ];
    for (const [override, field, label] of cases) {
      const result = validatePromotionsSettings({ ...baseState, ...override });
      expect(result.ok).toBe(false);
      expect(result.field).toBe(field);
      expect(result.label).toBe(label);
      // الرسالة اللي بتظهر للموظف بتسمّي الحقل والسبب.
      const message = describeBlockedSave(result);
      expect(message).toContain(label);
      expect(message).toContain(result.message);
      expect(message).toContain("مااتحفظتش");
    }
  });

  it("ignores conditional fields when their toggle is off", () => {
    const result = validatePromotionsSettings({
      ...baseState, firstOrderEnabled: false, firstOrderDiscount: "0",
      gameEnabled: false, gamePercent: "0", subEnabled: false, subValue: "0", subName: "",
    });
    expect(result).toEqual({ ok: true });
  });
});

describe("what the page writes", () => {
  it("builds the nested shape the server reads", () => {
    const expected = buildPromotionsSettings(baseState);
    expect(expected.nextOrderEmail).toEqual({ enabled: true, percent: 10 });
    expect(expected.subscriberGame).toEqual({ enabled: true, percent: 10, missPercent: 5, firstOrderOnly: false });
    expect(expected.subscriberDiscount).toEqual({ enabled: false, name: "خصم المشتركين", type: "percent", value: 15, firstOrderOnly: false });
  });

  it("flattens to dotted field paths, including nextOrderEmail", () => {
    const patch = buildPromotionsSettingsPatch(baseState);
    expect(patch["promotions.nextOrderEmail.enabled"]).toBe(true);
    expect(patch["promotions.nextOrderEmail.percent"]).toBe(10);
    expect(patch["promotions.firstOrderEnabled"]).toBe(false);
    expect(patch["promotions.subscriberGame.missPercent"]).toBe(5);
    expect(Object.keys(patch).every((key) => key.startsWith("promotions."))).toBe(true);
    // مفيش كائن متداخل متبقي: كل القيم بقت مسار عددي/بوليان/نص/مصفوفة.
    expect(Object.values(patch).some((value) => value && typeof value === "object" && !Array.isArray(value))).toBe(false);
    expect(patch["promotions.orderEmailRecommendations.productIds"]).toEqual([]);
    expect(patch["promotions.orderEmailRecommendations.topUp"]).toBe(true);
  });
});

describe("compareSavedSettings", () => {
  const expected = buildPromotionsSettings(baseState);

  it("accepts a read-back that matches", () => {
    expect(compareSavedSettings({ promotions: expected }, { promotions: expected })).toEqual({ ok: true, mismatches: [] });
  });

  it("treats a numeric string from the form as the stored number", () => {
    const stored = { ...expected, shippingCost: "70", firstOrderDiscount: "20" };
    expect(compareSavedSettings({ promotions: expected }, { promotions: stored }).ok).toBe(true);
  });

  it("catches a save that never persisted nextOrderEmail", () => {
    const { nextOrderEmail, ...withoutNextOrder } = expected;
    const result = compareSavedSettings({ promotions: expected }, { promotions: withoutNextOrder });
    expect(result.ok).toBe(false);
    expect(result.mismatches.map((m) => m.path)).toEqual([
      "promotions.nextOrderEmail.enabled",
      "promotions.nextOrderEmail.percent",
    ]);
    expect(result.mismatches[0].expected).toBe(true);
    expect(result.mismatches[0].actual).toBeUndefined();
  });

  it("catches a stale percent and a missing document", () => {
    const stale = { ...expected, nextOrderEmail: { enabled: true, percent: 5 } };
    const staleResult = compareSavedSettings({ promotions: expected }, { promotions: stale });
    expect(staleResult.mismatches).toEqual([
      { path: "promotions.nextOrderEmail.percent", expected: 10, actual: 5 },
    ]);

    const missingDoc = compareSavedSettings({ promotions: expected }, { promotions: null });
    expect(missingDoc.ok).toBe(false);
    expect(missingDoc.mismatches[0].path).toBe("promotions.shippingCost");
    expect(missingDoc.mismatches[0].actual).toBeUndefined();
  });

  it("catches a boolean that flipped", () => {
    const flipped = { ...expected, nextOrderEmail: { enabled: false, percent: 10 } };
    const result = compareSavedSettings({ promotions: expected }, { promotions: flipped });
    expect(result.mismatches).toEqual([
      { path: "promotions.nextOrderEmail.enabled", expected: true, actual: false },
    ]);
  });

  it("describes the failure with expected and actual values", () => {
    const { nextOrderEmail, ...withoutNextOrder } = expected;
    const result = compareSavedSettings({ promotions: expected }, { promotions: withoutNextOrder });
    const message = describeSettingsSaveFailure(result.mismatches);
    expect(message).toContain("promotions.nextOrderEmail.enabled");
    expect(message).toContain("المتوقع: true");
    expect(message).toContain("(غير موجود)");
  });
});

describe("global email recommendations slot", () => {
  const state = { ...baseState, emailRecommendationHandles: " Prod-A , prod-b, prod-a , prod-c ", emailRecommendationTopUp: false };

  it("normalizes the picks: lowercase, deduped, capped at six", () => {
    const expected = buildPromotionsSettings({
      ...state,
      emailRecommendationHandles: "a, b, c, d, e, f, g",
    });
    expect(expected.orderEmailRecommendations.productIds).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("writes the slot as an array plus the top-up flag and verifies it on read-back", () => {
    const expected = buildPromotionsSettings(state);
    expect(expected.orderEmailRecommendations).toEqual({ productIds: ["prod-a", "prod-b", "prod-c"], topUp: false });

    const patch = buildPromotionsSettingsPatch(state);
    expect(patch["promotions.orderEmailRecommendations.productIds"]).toEqual(["prod-a", "prod-b", "prod-c"]);
    expect(patch["promotions.orderEmailRecommendations.topUp"]).toBe(false);

    expect(compareSavedSettings({ promotions: expected }, { promotions: expected }).ok).toBe(true);

    const stale = { ...expected, orderEmailRecommendations: { productIds: ["prod-a"], topUp: false } };
    const result = compareSavedSettings({ promotions: expected }, { promotions: stale });
    expect(result.ok).toBe(false);
    expect(result.mismatches[0].path).toBe("promotions.orderEmailRecommendations.productIds");
  });
});
