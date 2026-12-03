// Tests for the Bosta zone mapping: province -> city, area name -> district/zone.
// Seeds were generated from live Bosta lists (2026-12-03); only exact,
// unambiguous Arabic name matches are seeded — ambiguous names are left
// out on purpose and must fall back to the staff picker.
import { describe, expect, it } from "vitest";
import {
  BOSTA_ALL_CITIES,
  bostaAreaFields,
  storedBostaArea,
  BOSTA_CITIES_BY_PROVINCE,
  filterBostaDistricts,
  findBostaCityById,
  BOSTA_DISTRICT_SEED,
  BOSTA_ZONE_SEED,
  normalizeAreaName,
  resolveBostaArea,
  resolveBostaCity,
} from "@/lib/bostaZones";

describe("normalizeAreaName", () => {
  it("unifies alef forms, teh marbuta and yeh", () => {
    expect(normalizeAreaName("الإسكندرية")).toBe("الاسكندريه");
    expect(normalizeAreaName("مصر الجديدة")).toBe("مصر الجديده");
    expect(normalizeAreaName("المعادى")).toBe("المعادي");
  });

  it("strips diacritics and converts Arabic-Indic digits", () => {
    expect(normalizeAreaName("١٥ مايو")).toBe("15 مايو");
    expect(normalizeAreaName("المَعادي")).toBe("المعادي");
  });

  it("trims and collapses whitespace", () => {
    expect(normalizeAreaName("  مدينة   نصر ")).toBe("مدينه نصر");
  });
});

describe("resolveBostaCity", () => {
  it("maps all 27 checkout governorates to Bosta cities", () => {
    expect(Object.keys(BOSTA_CITIES_BY_PROVINCE)).toHaveLength(27);
    expect(resolveBostaCity("القاهرة").cityId).toBe("FceDyHXwpSYYF9zGW");
    expect(resolveBostaCity("الجيزة").cityId).toBe("0064Qb0OgcA");
    expect(resolveBostaCity("الإسكندرية").cityId).toBe("Jrb6X6ucjiYgMP4T7");
    expect(resolveBostaCity("أسيوط").cityId).toBe("7mDPAohM3ArSZmWTm");
    expect(resolveBostaCity("جنوب سيناء").cityId).toBe("nG_c44vHQht");
  });

  it("matches with or without the ال prefix", () => {
    expect(resolveBostaCity("قاهرة").cityId).toBe("FceDyHXwpSYYF9zGW");
  });

  it("returns null for unknown provinces and for North Coast (no WIND governorate)", () => {
    expect(resolveBostaCity("غير معروفة")).toBeNull();
    expect(resolveBostaCity("الساحل الشمالي")).toBeNull();
  });
});

describe("resolveBostaArea", () => {
  it("resolves a district-level match with zone and district ids", () => {
    const area = resolveBostaArea({ province: "القاهرة", city: "المعادي" });
    expect(area.level).toBe("district");
    expect(area.cityId).toBe("FceDyHXwpSYYF9zGW");
    expect(area.zoneId).toBe("oTL8FAlzHa");
    expect(area.districtId).toBe("u4U-TSA_cG");
  });

  it("resolves a zone-level match when the area is wider than one district", () => {
    const area = resolveBostaArea({ province: "القاهرة", city: "مدينة نصر" });
    expect(area.level).toBe("zone");
    expect(area.zoneId).toBe("8wlSvImUB7P");
    expect(area.districtId).toBeNull();
  });

  it("resolves 6 October to its Giza zone", () => {
    const area = resolveBostaArea({ province: "الجيزة", city: "6 أكتوبر" });
    expect(area.level).toBe("zone");
    expect(area.cityId).toBe("0064Qb0OgcA");
    expect(area.zoneId).toBe("QoHN-zG2tF");
  });

  it("falls back to city level for an ambiguous name (present in two cities)", () => {
    // المنتزه exists in both Cairo and Alexandria — deliberately unseeded.
    expect(BOSTA_DISTRICT_SEED["المنتزه"]).toBeUndefined();
    expect(BOSTA_ZONE_SEED["المنتزه"]).toBeUndefined();
    const area = resolveBostaArea({ province: "القاهرة", city: "المنتزه" });
    expect(area.level).toBe("city");
    expect(area.districtId).toBeNull();
    expect(area.zoneId).toBeNull();
  });

  it("falls back to city level for an unmatched area (5th Settlement splits into sub-districts)", () => {
    const area = resolveBostaArea({ province: "القاهرة", city: "التجمع الخامس" });
    expect(area.level).toBe("city");
    expect(area.cityId).toBe("FceDyHXwpSYYF9zGW");
  });

  it("matches a part of the city field split on a dash", () => {
    const area = resolveBostaArea({ province: "القاهرة", city: "مدينة نصر - الحي الثامن" });
    expect(area.level).toBe("zone");
    expect(area.zoneId).toBe("8wlSvImUB7P");
  });

  it("returns null when the province itself is unknown", () => {
    expect(resolveBostaArea({ province: "غير معروفة", city: "المعادي" })).toBeNull();
  });
});

describe("all Bosta cities", () => {
  it("lists every Bosta city: 27 governorates plus the North Coast", () => {
    expect(BOSTA_ALL_CITIES).toHaveLength(28);
    expect(new Set(BOSTA_ALL_CITIES.map((c) => c.cityId)).size).toBe(28);
    expect(findBostaCityById("2hGtNLfRgqGrJjnW9").name).toBe("North Coast");
    expect(findBostaCityById("0064Qb0OgcA").name).toBe("Giza");
  });

  it("rejects an unknown city id", () => {
    expect(findBostaCityById("nope")).toBeNull();
    expect(findBostaCityById("")).toBeNull();
    expect(findBostaCityById(undefined)).toBeNull();
  });
});

describe("filterBostaDistricts", () => {
  const rows = [
    { zoneId: "z1", zoneName: "Dokki", zoneOtherName: "الدقي", districtId: "d1", districtName: "Dokki", districtOtherName: "الدقي" },
    { zoneId: "z1", zoneName: "Dokki", zoneOtherName: "الدقي", districtId: "d2", districtName: "Mesaha Square", districtOtherName: "ميدان المساحة" },
    { zoneId: "z2", zoneName: "New Cairo", zoneOtherName: "القاهره الجديده", districtId: "d3", districtName: "1st Settlement", districtOtherName: "التجمع الاول" },
  ];

  it("returns everything for an empty query", () => {
    expect(filterBostaDistricts(rows, "")).toHaveLength(3);
    expect(filterBostaDistricts(rows, "   ")).toHaveLength(3);
  });

  it("matches Arabic partials ignoring hamza, ta marbuta and ال", () => {
    expect(filterBostaDistricts(rows, "دق").map((r) => r.districtId)).toEqual(["d1", "d2"]);
    expect(filterBostaDistricts(rows, "القاهرة الجديدة").map((r) => r.districtId)).toEqual(["d3"]);
    expect(filterBostaDistricts(rows, "التجمع الأول").map((r) => r.districtId)).toEqual(["d3"]);
  });

  it("matches English case-insensitively and needs every word", () => {
    expect(filterBostaDistricts(rows, "NEW cairo").map((r) => r.districtId)).toEqual(["d3"]);
    expect(filterBostaDistricts(rows, "dokki square").map((r) => r.districtId)).toEqual(["d2"]);
    expect(filterBostaDistricts(rows, "zzz")).toEqual([]);
  });

  it("copes with a missing list", () => {
    expect(filterBostaDistricts(null, "دق")).toEqual([]);
  });
});

describe("stored Bosta area", () => {
  const ids = {
    bostaAreaCityId: "0064Qb0OgcA",
    bostaAreaZoneId: "RV-5b2tDKm-",
    bostaAreaDistrictId: "ILMhxwMgTrH",
    bostaAreaZoneName: "Dokki",
    bostaAreaDistrictName: "Dokki",
  };

  it("reads a valid stored area", () => {
    const area = storedBostaArea(ids);
    expect(area).toMatchObject({ cityId: "0064Qb0OgcA", cityName: "Giza", districtId: "ILMhxwMgTrH", level: "stored" });
  });

  it("returns null for missing, unknown-city or malformed ids", () => {
    expect(storedBostaArea({})).toBeNull();
    expect(storedBostaArea(null)).toBeNull();
    expect(storedBostaArea({ ...ids, bostaAreaCityId: "nope" })).toBeNull();
    expect(storedBostaArea({ ...ids, bostaAreaDistrictId: "" })).toBeNull();
    expect(storedBostaArea({ ...ids, bostaAreaZoneId: "bad id!" })).toBeNull();
    expect(storedBostaArea({ ...ids, bostaAreaDistrictId: "x".repeat(65) })).toBeNull();
  });

  it("builds the fields to store and round-trips", () => {
    const fields = bostaAreaFields(
      { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "z", zoneName: "Z", districtId: "d", districtName: null },
      "admin",
    );
    expect(fields.bostaAreaSource).toBe("admin");
    expect(fields.bostaAreaDistrictName).toBeNull();
    expect(storedBostaArea(fields)).toMatchObject({ cityName: "Giza", zoneId: "z", districtId: "d" });
  });
});
