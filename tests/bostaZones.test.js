// Tests for the Bosta zone mapping: province -> city, area name -> district/zone.
// Seeds were generated from live Bosta lists (2026-12-03); only exact,
// unambiguous Arabic name matches are seeded — ambiguous names are left
// out on purpose and must fall back to the staff picker.
import { describe, expect, it } from "vitest";
import {
  BOSTA_CITIES_BY_PROVINCE,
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
