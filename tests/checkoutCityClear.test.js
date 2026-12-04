import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CITY_CLEARED_NOTE, cityAfterGovernorateChange } from "../src/lib/checkoutCityClear";

const page = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");

describe("clearing a picked city when the governorate changes", () => {
  it("uses the approved note text", () => {
    expect(CITY_CLEARED_NOTE).toBe("قمت بتغيير المحافظة، أدخل المدينة");
  });
  it("clears a city that came from a suggestion and shows the note", () => {
    expect(cityAfterGovernorateChange({ city: "جناكليس", cityFromPick: true, changed: true }))
      .toEqual({ city: "", cityFromPick: false, showNote: true });
  });
  it("keeps free text the customer typed", () => {
    expect(cityAfterGovernorateChange({ city: "حي الورود", cityFromPick: false, changed: true }))
      .toEqual({ city: "حي الورود", cityFromPick: false, showNote: false });
  });
  it("keeps a picked city when the governorate did not really change", () => {
    expect(cityAfterGovernorateChange({ city: "جناكليس", cityFromPick: true, changed: false }).city).toBe("جناكليس");
  });
});

describe("page wiring", () => {
  it("tracks picks, clears the note on typing, and shows a soft amber note, not red", () => {
    expect(page).toContain("setCityFromPick(Boolean(name))");
    expect(page).toContain("if (name === 'city')");
    expect(page).toContain("setCityClearedNote(false)");
    expect(page).toContain('data-testid="city-cleared-note"');
    expect(page).toContain("text-amber-700");
    expect(page).toContain("cityClearedNote && !errors.city && !formData.city");
  });
});
