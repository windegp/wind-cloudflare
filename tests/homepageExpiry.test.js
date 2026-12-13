import { describe, it, expect } from "vitest";
import { isHomepageItemLive, filterExpiredHomepage } from "../src/lib/homepageExpiry.js";

const dec13 = new Date("2026-12-13T10:00:00+02:00");
const nov20 = new Date("2026-11-20T10:00:00+02:00");

describe("homepage expiry", () => {
  it("hides White Friday banner outside November, shows it in November", () => {
    const banner = { data: { bannerTitle: "عروض الجمعة البيضاء" } };
    expect(isHomepageItemLive(banner, dec13)).toBe(false);
    expect(isHomepageItemLive(banner, nov20)).toBe(true);
  });
  it("respects explicit endsAt/startsAt", () => {
    expect(isHomepageItemLive({ endsAt: "2026-12-01" }, dec13)).toBe(false);
    expect(isHomepageItemLive({ endsAt: "2027-01-01" }, dec13)).toBe(true);
    expect(isHomepageItemLive({ startsAt: "2027-01-01" }, dec13)).toBe(false);
  });
  it("filters sections and hero slides, keeps the rest", () => {
    const data = {
      layout: { sections: [{ data: { title: "الجمعة البيضاء" } }, { data: { title: "وصل حديثاً" } }] },
      hero: { slides: [{ title: "White Friday" }, { title: "تشكيلة الشتاء" }] },
    };
    const out = filterExpiredHomepage(data, dec13);
    expect(out.layout.sections).toHaveLength(1);
    expect(out.hero.slides).toHaveLength(1);
    expect(out.hero.slides[0].title).toBe("تشكيلة الشتاء");
  });
});
