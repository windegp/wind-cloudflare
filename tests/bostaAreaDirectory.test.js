// The admin area directory: every Bosta city's districts in one searchable
// list, each row tagged with its governorate so the manual-order form can
// fill the governorate in from the picked area.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AREA_DIRECTORY_LIMIT,
  AREA_DIRECTORY_TTL_MS,
  buildAreaDirectory,
  cityGovernorateLabel,
  getAreaDirectory,
  listGovernorateAreas,
  resetAreaDirectoryCache,
  searchAreaDirectory,
  toDirectoryEntries,
} from "@/lib/bostaAreaDirectory";
import { BOSTA_ALL_CITIES } from "@/lib/bostaZones";

const ALEX = "Jrb6X6ucjiYgMP4T7";
const CAIRO = "FceDyHXwpSYYF9zGW";
const NORTH_COAST = "2hGtNLfRgqGrJjnW9";

const row = (districtOtherName, zoneOtherName, suffix = "1") => ({
  zoneId: `z-${suffix}`,
  zoneName: "Zone",
  zoneOtherName,
  districtId: `d-${suffix}`,
  districtName: "District",
  districtOtherName,
  dropOffAvailability: true,
});

afterEach(() => {
  resetAreaDirectoryCache();
});

describe("cityGovernorateLabel", () => {
  it("names the governorate that owns the Bosta city", () => {
    expect(cityGovernorateLabel(ALEX)).toBe("الإسكندرية");
    expect(cityGovernorateLabel(CAIRO)).toBe("القاهرة");
  });

  it("falls back to the city's own name when it has no governorate", () => {
    expect(cityGovernorateLabel(NORTH_COAST)).toBe("الساحل الشمالي");
  });

  it("returns nothing for an unknown id instead of inventing a name", () => {
    expect(cityGovernorateLabel("nope")).toBe("");
    expect(cityGovernorateLabel(undefined)).toBe("");
  });
});

describe("toDirectoryEntries", () => {
  it("tags every district with its governorate and keeps the Bosta ids", () => {
    const entries = toDirectoryEntries(ALEX, [row("سموحة", "سموحة", "a")]);
    expect(entries).toEqual([
      {
        name: "سموحة",
        zone: "سموحة",
        governorate: "الإسكندرية",
        cityId: ALEX,
        zoneId: "z-a",
        districtId: "d-a",
      },
    ]);
  });

  it("prefers the Arabic name and drops rows without one", () => {
    const entries = toDirectoryEntries(CAIRO, [
      { zoneId: "z", zoneName: "Z", districtId: "d", districtName: "Nasr City" },
      { zoneId: "z", zoneName: "Z", districtId: "d2", districtOtherName: "  " },
    ]);
    expect(entries.map((entry) => entry.name)).toEqual(["Nasr City"]);
  });

  it("de-duplicates the same area inside one governorate", () => {
    const entries = toDirectoryEntries(CAIRO, [
      row("المعادي", "المعادي", "1"),
      row("المعادي", "المعادي", "2"),
    ]);
    expect(entries).toHaveLength(1);
  });

  it("tolerates an empty or broken district list", () => {
    expect(toDirectoryEntries(CAIRO, null)).toEqual([]);
    expect(toDirectoryEntries(CAIRO, [null, {}])).toEqual([]);
  });
});

describe("buildAreaDirectory", () => {
  const districtsByCity = {
    [ALEX]: [row("سموحة", "سموحة", "alex"), row("المنتزه", "المنتزه", "alex2")],
    [CAIRO]: [row("المنتزه", "المنتزه", "cairo"), row("المعادي", "المعادي", "cairo2")],
  };

  it("covers every Bosta city, including the ones outside the governorate map", async () => {
    const asked = [];
    const getDistricts = vi.fn(async (cityId) => {
      asked.push(cityId);
      return { districts: districtsByCity[cityId] || [] };
    });
    await buildAreaDirectory({ getDistricts });
    expect(new Set(asked)).toEqual(new Set(BOSTA_ALL_CITIES.map((city) => city.cityId)));
  });

  it("keeps the same area name once per governorate so staff can tell them apart", async () => {
    const entries = await buildAreaDirectory({
      getDistricts: async (cityId) => ({ districts: districtsByCity[cityId] || [] }),
    });
    const muntazah = entries.filter((entry) => entry.name === "المنتزه");
    expect(muntazah.map((entry) => entry.governorate).sort()).toEqual(["الإسكندرية", "القاهرة"]);
  });

  it("keeps working when one city is down at Bosta", async () => {
    const entries = await buildAreaDirectory({
      getDistricts: async (cityId) => {
        if (cityId === CAIRO) throw new Error("bosta down");
        return { districts: districtsByCity[cityId] || [] };
      },
    });
    expect(entries.some((entry) => entry.name === "سموحة")).toBe(true);
    expect(entries.some((entry) => entry.name === "المعادي")).toBe(false);
  });

  it("returns a sorted, stable list", async () => {
    const entries = await buildAreaDirectory({
      getDistricts: async (cityId) => ({ districts: districtsByCity[cityId] || [] }),
    });
    const names = entries.map((entry) => entry.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "ar")));
  });
});

describe("getAreaDirectory", () => {
  it("builds once and serves the rest from memory", async () => {
    const build = vi.fn(async () => toDirectoryEntries(ALEX, [row("سموحة", "سموحة")]));
    await getAreaDirectory({ build });
    await getAreaDirectory({ build });
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("rebuilds after the TTL and after a reset", async () => {
    let now = 1_000;
    const build = vi.fn(async () => toDirectoryEntries(ALEX, [row("سموحة", "سموحة")]));
    await getAreaDirectory({ now: () => now, build });
    now += AREA_DIRECTORY_TTL_MS + 1;
    await getAreaDirectory({ now: () => now, build });
    expect(build).toHaveBeenCalledTimes(2);

    resetAreaDirectoryCache();
    await getAreaDirectory({ now: () => now, build });
    expect(build).toHaveBeenCalledTimes(3);
  });

  it("does not cache a failed build", async () => {
    const build = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    await expect(getAreaDirectory({ build })).rejects.toThrow("down");
    await expect(getAreaDirectory({ build })).resolves.toEqual([]);
  });
});

describe("searchAreaDirectory", () => {
  const entries = [
    ...toDirectoryEntries(ALEX, [row("سموحة", "سموحة", "a"), row("المنتزه", "المنتزه", "b")]),
    ...toDirectoryEntries(CAIRO, [row("المنتزه", "المنتزه", "c"), row("المعادي", "المعادي", "d")]),
  ];

  it("finds an area in another governorate without knowing the governorate", () => {
    const { items } = searchAreaDirectory(entries, "سموحة");
    expect(items.map((entry) => entry.name)).toEqual(["سموحة"]);
    expect(items[0].governorate).toBe("الإسكندرية");
  });

  it("ignores Arabic spelling differences in the query", () => {
    expect(searchAreaDirectory(entries, "سموحه").items).toHaveLength(1);
    expect(searchAreaDirectory(entries, "المعادى").items).toHaveLength(1);
  });

  it("narrows by governorate when the name exists in more than one", () => {
    const all = searchAreaDirectory(entries, "المنتزه");
    expect(all.total).toBe(2);
    const narrowed = searchAreaDirectory(entries, "المنتزه القاهرة");
    expect(narrowed.items.map((entry) => entry.governorate)).toEqual(["القاهرة"]);
  });

  it("returns nothing for a query that is empty or under two characters", () => {
    expect(searchAreaDirectory(entries, "")).toEqual({ items: [], total: 0, truncated: false });
    expect(searchAreaDirectory(entries, "س")).toEqual({ items: [], total: 0, truncated: false });
    expect(searchAreaDirectory(entries, "   ")).toEqual({ items: [], total: 0, truncated: false });
  });

  it("caps the rows it returns and says so", () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      toDirectoryEntries(ALEX, [row(`منطقه${index}`, `منطقه${index}`, String(index))])[0],
    );
    const capped = searchAreaDirectory(many, "منطقه");
    expect(capped.items).toHaveLength(AREA_DIRECTORY_LIMIT);
    expect(capped.total).toBe(40);
    expect(capped.truncated).toBe(true);
    expect(searchAreaDirectory(many, "منطقه", { limit: 5 }).items).toHaveLength(5);
  });

  it("survives a directory that never loaded", () => {
    expect(searchAreaDirectory(null, "سموحة")).toEqual({ items: [], total: 0, truncated: false });
  });
});

describe("listGovernorateAreas", () => {
  const entries = [
    ...toDirectoryEntries(ALEX, [row("سموحة", "سموحة", "a"), row("المنتزه", "المنتزه", "b")]),
    ...toDirectoryEntries(CAIRO, [row("المعادي", "المعادي", "c")]),
  ];

  it("returns the areas of one governorate", () => {
    const { items } = listGovernorateAreas(entries, "الإسكندرية");
    expect(items.map((entry) => entry.name).sort()).toEqual(["المنتزه", "سموحة"]);
  });

  it("matches the governorate with the same Arabic normalization", () => {
    expect(listGovernorateAreas(entries, "الاسكندريه").items).toHaveLength(2);
  });

  it("returns nothing for an unknown or empty governorate", () => {
    expect(listGovernorateAreas(entries, "").items).toEqual([]);
    expect(listGovernorateAreas(entries, "أسوان").items).toEqual([]);
    expect(listGovernorateAreas(null, "الإسكندرية").items).toEqual([]);
  });

  it("caps the list", () => {
    expect(listGovernorateAreas(entries, "الإسكندرية", { limit: 1 }).items).toHaveLength(1);
  });
});
