// The admin manual-order page offers the same Bosta area suggestions as the
// checkout (#107), on the same free-text city field. Nothing about the order
// itself changes: the picked name is just typed into the field.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const formSource = readFileSync(
  new URL("../src/app/admin/orders/new/ManualOrderForm.js", import.meta.url),
  "utf8",
);
const pageSource = readFileSync(
  new URL("../src/app/admin/orders/new/page.js", import.meta.url),
  "utf8",
);
const manualOrderSource = readFileSync(new URL("../src/lib/manualOrder.js", import.meta.url), "utf8");
const durableSource = readFileSync(new URL("../src/lib/durableCheckout.js", import.meta.url), "utf8");

// كتلة حقل المدينة في الفورم
const cityBlock = (() => {
  const start = formSource.indexOf('label="المدينة / المنطقة"');
  expect(start).toBeGreaterThan(-1);
  return formSource.slice(start, start + 900);
})();

describe("admin manual order — area suggestions", () => {
  it("reuses the checkout component and hook", () => {
    expect(formSource).toContain(
      'import CityAreaSuggestions, { useCityAreaSuggestions } from "@/components/checkout/CityAreaSuggestions"',
    );
    expect(formSource).toContain("useCityAreaSuggestions({");
    expect(cityBlock).toContain("<CityAreaSuggestions {...areaSearch.panelProps} />");
  });

  it("feeds the hook the governorate and the typed city", () => {
    expect(formSource).toContain("governorate: values.governorate || \"\"");
    expect(formSource).toContain("value: values.city || \"\"");
    expect(formSource).toContain('onPick: (areaName) => onChange("city", areaName)');
  });

  it("keeps the city a free-text field that still posts what the staff types", () => {
    expect(cityBlock).toContain('name="city"');
    expect(cityBlock).toContain('onChange={(event) => onChange("city", event.target.value)}');
    expect(cityBlock).toContain("value={values.city || \"\"}");
    expect(cityBlock).not.toContain("required");
    expect(cityBlock).not.toContain("pattern=");
    expect(cityBlock).not.toContain("disabled");
  });

  it("renders the panel outside the field label so a pick cannot re-open it", () => {
    const panelAt = cityBlock.indexOf("<CityAreaSuggestions");
    const labelClosedAt = cityBlock.indexOf("</Field>");
    expect(labelClosedAt).toBeGreaterThan(-1);
    expect(panelAt).toBeGreaterThan(labelClosedAt);
  });

  it("adds no area ids to the order or to checkout persistence", () => {
    expect(manualOrderSource).not.toContain("bostaArea");
    expect(manualOrderSource).not.toContain("districtId");
    expect(durableSource).not.toContain("bostaArea");
    expect(pageSource).not.toContain("bostaAreaDistrictId");
  });
});
