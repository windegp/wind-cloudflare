// Tests for the checkout area-search helper: governorate -> Bosta city
// mapping, Arabic normalization, and suggestion filtering.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AREA_SUGGESTION_LIMIT,
  GOVERNORATE_BOSTA_CITY_IDS,
  governorateCityId,
  normalizeAreaQuery,
  searchAreas,
} from "@/lib/bostaAreaSearch";
import { BOSTA_CITIES_BY_PROVINCE } from "@/lib/bostaZones";

const pageSource = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");

// نفس قايمة المحافظات اللي في صفحة الشيك آوت، مقروءة من الصفحة نفسها
// عشان التيست يفشل لو الصفحة أضافت محافظة مش موجودة في خريطة المدن.
function checkoutGovernorates() {
  const match = pageSource.match(/const governorates = \[([\s\S]*?)\];/);
  expect(match).toBeTruthy();
  return JSON.parse(`[${match[1].replace(/,\s*$/, "")}]`);
}

const AREAS = [
  { name: "الدقي", zone: "الدقي" },
  { name: "الدقي", zone: "الدقي" },
  { name: "المهندسين", zone: "العجوزة" },
  { name: "مدينة نصر", zone: "مدينة نصر" },
  { name: "6 أكتوبر", zone: "6 أكتوبر" },
];

describe("governorate -> Bosta city", () => {
  it("covers every governorate in the checkout page", () => {
    for (const governorate of checkoutGovernorates()) {
      expect(governorateCityId(governorate)).toBe(
        BOSTA_CITIES_BY_PROVINCE[governorate].cityId,
      );
    }
  });

  it("stays in sync with the server city table", () => {
    expect(Object.keys(GOVERNORATE_BOSTA_CITY_IDS).sort()).toEqual(
      Object.keys(BOSTA_CITIES_BY_PROVINCE).sort(),
    );
    for (const [governorate, info] of Object.entries(BOSTA_CITIES_BY_PROVINCE)) {
      expect(GOVERNORATE_BOSTA_CITY_IDS[governorate]).toBe(info.cityId);
    }
  });

  it("accepts the usual spellings and rejects unknown ones", () => {
    const cairo = BOSTA_CITIES_BY_PROVINCE["القاهرة"].cityId;
    expect(governorateCityId("القاهره")).toBe(cairo);
    expect(governorateCityId("القاهرة")).toBe(cairo);
    expect(governorateCityId("اسيوط")).toBe(BOSTA_CITIES_BY_PROVINCE["أسيوط"].cityId);
    // الساحل الشمالي مدينة عند بوسطة ومالهاش محافظة في الشيك آوت.
    expect(governorateCityId("الساحل الشمالي")).toBe(null);
    expect(governorateCityId("")).toBe(null);
    expect(governorateCityId(undefined)).toBe(null);
  });
});

describe("normalizeAreaQuery", () => {
  it("unifies Arabic letters, digits and spacing", () => {
    expect(normalizeAreaQuery("الدقى")).toBe(normalizeAreaQuery("الدقي"));
    expect(normalizeAreaQuery("أكتوبر")).toBe("اكتوبر");
    expect(normalizeAreaQuery("١٥ مايو")).toBe("15 مايو");
    expect(normalizeAreaQuery("  مدينة   نصر ")).toBe("مدينه نصر");
    expect(normalizeAreaQuery("New Cairo")).toBe("new cairo");
  });
});

describe("searchAreas", () => {
  it("returns the list for an empty query", () => {
    const result = searchAreas(AREAS, "");
    expect(result.items).toHaveLength(AREAS.length);
    expect(result.truncated).toBe(false);
  });

  it("matches a partial Arabic name with or without the article", () => {
    expect(searchAreas(AREAS, "دق").items[0].name).toBe("الدقي");
    expect(searchAreas(AREAS, "المهند").items[0].name).toBe("المهندسين");
  });

  it("matches every word across the name and the zone", () => {
    expect(searchAreas(AREAS, "مدينة نصر").items).toHaveLength(1);
    expect(searchAreas(AREAS, "عجوزة مهندسين").items[0].name).toBe("المهندسين");
  });

  it("returns no items when nothing matches, without any message", () => {
    const result = searchAreas(AREAS, "منطقة مش موجودة");
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.truncated).toBe(false);
  });

  it("caps the rendered list and flags the cut", () => {
    const many = Array.from({ length: AREA_SUGGESTION_LIMIT + 5 }, (_, index) => ({
      name: `منطقة ${index}`,
      zone: "حي",
    }));
    const result = searchAreas(many, "");
    expect(result.items).toHaveLength(AREA_SUGGESTION_LIMIT);
    expect(result.total).toBe(AREA_SUGGESTION_LIMIT + 5);
    expect(result.truncated).toBe(true);
  });

  it("survives a missing list", () => {
    expect(searchAreas(null, "الدقي").items).toEqual([]);
    expect(searchAreas(undefined, "").items).toEqual([]);
  });
});
