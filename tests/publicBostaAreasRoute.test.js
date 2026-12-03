// Tests for GET /api/bosta/areas — the public area-suggestion feed used by
// the checkout city field. Public read-only, cached, names only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetBostaDistrictCache } from "@/lib/bostaDistrictCache";
import { GET } from "@/app/api/bosta/areas/route";

const CAIRO = "FceDyHXwpSYYF9zGW";

function get(query = "") {
  return GET(new Request(`https://windeg.com/api/bosta/areas${query}`));
}

function stubBosta(rows) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, data: rows }),
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const ROWS = [
  {
    zoneId: "z1",
    zoneName: "Dokki",
    zoneOtherName: "الدقي",
    districtId: "d1",
    districtName: "Dokki",
    districtOtherName: "الدقي",
    dropOffAvailability: true,
  },
  {
    // نفس الاسم في حي تاني: لازم يظهر مرة واحدة بس
    zoneId: "z2",
    zoneName: "Agouza",
    zoneOtherName: "العجوزة",
    districtId: "d2",
    districtName: "Dokki",
    districtOtherName: "الدقي",
    dropOffAvailability: true,
  },
  {
    zoneId: "z2",
    zoneName: "Agouza",
    zoneOtherName: "العجوزة",
    districtId: "d3",
    districtName: "Mohandessin",
    districtOtherName: "المهندسين",
    dropOffAvailability: true,
  },
  {
    // غير متاح للتوصيل: الكاش بيستبعده قبل ما يوصل للرد
    zoneId: "z3",
    zoneName: "Haram",
    zoneOtherName: "الهرم",
    districtId: "d4",
    districtName: "Haram",
    districtOtherName: "الهرم",
    dropOffAvailability: false,
  },
  {
    // من غير اسم عربي: بنرجع الاسم الإنجليزي
    zoneId: "z4",
    zoneName: "Zahraa",
    zoneOtherName: "",
    districtId: "d5",
    districtName: "Zahraa ElMaadi",
    districtOtherName: "",
    dropOffAvailability: true,
  },
];

beforeEach(() => {
  resetBostaDistrictCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/bosta/areas", () => {
  it("returns de-duplicated Arabic area names with their zone", async () => {
    stubBosta(ROWS);
    const res = await get(`?cityId=${CAIRO}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.cityId).toBe(CAIRO);
    expect(body.count).toBe(body.areas.length);
    const names = body.areas.map((area) => area.name);
    expect(names.sort()).toEqual(["الدقي", "المهندسين", "Zahraa ElMaadi"].sort());
    expect(body.areas.find((area) => area.name === "الدقي").zone).toBe("");
    expect(body.areas.find((area) => area.name === "المهندسين").zone).toBe("العجوزة");
  });

  it("sorts by the area name and drops a zone the name already repeats", async () => {
    stubBosta([
      {
        zoneId: "z1",
        zoneName: "ElShorouk",
        zoneOtherName: "الشروق",
        districtId: "d1",
        districtName: "Shorouk Compound",
        districtOtherName: "(الشروق) كمبوند الحياه",
        dropOffAvailability: true,
      },
      {
        zoneId: "z2",
        zoneName: "Nasr City",
        zoneOtherName: "مدينة نصر",
        districtId: "d2",
        districtName: "10th District",
        districtOtherName: "الحي العاشر",
        dropOffAvailability: true,
      },
    ]);
    const body = await (await get(`?cityId=${CAIRO}`)).json();
    // الترتيب على الاسم من غير القوس: الحي العاشر قبل كمبوند الحياه.
    expect(body.areas[0]).toEqual({ name: "الحي العاشر", zone: "مدينة نصر" });
    // الحي مكرر جوه الاسم، فمفيش سطر تاني.
    expect(body.areas[1]).toEqual({ name: "(الشروق) كمبوند الحياه", zone: "" });
  });

  it("never exposes Bosta ids to the storefront", async () => {
    stubBosta(ROWS);
    const body = await (await get(`?cityId=${CAIRO}`)).json();
    for (const area of body.areas) {
      expect(Object.keys(area).sort()).toEqual(["name", "zone"]);
    }
  });

  it("drops districts that are not available for drop-off", async () => {
    stubBosta(ROWS);
    const body = await (await get(`?cityId=${CAIRO}`)).json();
    expect(body.areas.some((area) => area.name === "الهرم")).toBe(false);
  });

  it("marks a stale list when Bosta is down after a good fetch", async () => {
    stubBosta(ROWS);
    await get(`?cityId=${CAIRO}`);
    // بعد 7 ساعات النسخة المحفوظة بقت قديمة: النداء بيحاول بوسطة تاني.
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start + 7 * 60 * 60 * 1000);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const body = await (await get(`?cityId=${CAIRO}`)).json();
    nowSpy.mockRestore();
    expect(body.success).toBe(true);
    expect(body.stale).toBe(true);
    expect(body.areas.length).toBeGreaterThan(0);
  });

  it("serves the cached list without calling Bosta again", async () => {
    const fetchMock = stubBosta(ROWS);
    await get(`?cityId=${CAIRO}`);
    await get(`?cityId=${CAIRO}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sets a public cache header", async () => {
    stubBosta(ROWS);
    const res = await get(`?cityId=${CAIRO}`);
    const header = res.headers.get("cache-control") || "";
    expect(header).toContain("public");
    expect(header).toContain("s-maxage=");
  });

  it("rejects a missing, malformed or unknown city id", async () => {
    stubBosta(ROWS);
    for (const query of ["", "?cityId=", "?cityId=abc", "?cityId=!!", `?cityId=${"x".repeat(80)}`]) {
      const res = await get(query);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_city_id");
    }
  });

  it("answers 502 when Bosta is unavailable and nothing is cached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const res = await get(`?cityId=${CAIRO}`);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("bosta_unavailable");
  });
});
