// Guards for PR "checkout area search": the city field keeps its free-text
// behaviour, and nothing about pricing, the quote or order persistence moved.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const pageSource = read("../src/app/checkout/page.js");
const pricingSource = read("../src/lib/serverCheckoutPricing.js");
const durableSource = read("../src/lib/durableCheckout.js");
const componentSource = read("../src/components/checkout/CityAreaSuggestions.jsx");

describe("checkout city field wiring", () => {
  it("renders the suggestions on the city field", () => {
    expect(pageSource).toContain("useCityAreaSuggestions");
    expect(pageSource).toContain("<CityAreaSuggestions {...areaSearch.panelProps} />");
  });

  it("keeps the city a free-text field posted as name=\"city\"", () => {
    const block = pageSource.slice(
      pageSource.indexOf('name="city"') - 200,
      pageSource.indexOf('name="city"') + 900,
    );
    expect(block).toContain("onChange={handleInputChange}");
    expect(block).toContain("value={formData.city}");
    expect(block).toContain('enterKeyHint="next"');
    // مفيش required ولا pattern بيمنع الكتابة الحرة
    expect(block).not.toContain("required");
    expect(block).not.toContain("pattern=");
  });

  it("still moves focus from the city field to the governorate on Enter", () => {
    const enterKey = read("../src/lib/checkoutEnterKey.js");
    expect(enterKey).toContain('"city"');
    expect(pageSource).toContain("onKeyDown={handleFormKeyDown}");
  });

  it("keeps the existing Enter-key hints on the rest of the form", () => {
    expect((pageSource.match(/enterKeyHint="next"/g) || []).length).toBeGreaterThanOrEqual(8);
    expect(pageSource).toContain('enterKeyHint="done"');
  });
});

describe("pricing and quote are untouched", () => {
  it("the live quote key still follows the governorate only", () => {
    const keyLine = pageSource
      .split("\n")
      .find((line) => line.includes("const quoteInputKey ="));
    expect(keyLine).toBeTruthy();
    expect(keyLine).toContain("formData.governorate");
    expect(keyLine).not.toContain("formData.city");
  });

  it("shipping is priced from the governorate and never from the city", () => {
    expect(pricingSource).toContain("shippingCostByGovernorate[input.governorate]");
    expect(pricingSource).not.toContain("input.city");
    expect(pricingSource).not.toContain("customer.city");
  });

  it("stores no Bosta area ids on the order (search-only option)", () => {
    expect(durableSource).not.toContain("bostaArea");
    expect(pageSource).not.toContain("bostaAreaDistrictId");
    expect(componentSource).not.toContain("districtId");
  });
});

describe("suggestions never block the customer", () => {
  it("shows no 'not found' message in the component", () => {
    expect(componentSource).not.toContain("لا توجد");
    expect(componentSource).not.toContain("لا نتائج");
    expect(componentSource).not.toContain("غير موجود");
  });

  it("falls back to free text when the request fails", () => {
    // فشل الجلب بيتمسك في catch ويسيب القايمة null، فاللوحة بتختفي.
    expect(componentSource).toContain(".catch(() => {})");
    expect(componentSource).toContain("if (!list) return;");
  });

  it("offers a scroll cue: visible scrollbar class, partial row and a fade", () => {
    expect(componentSource).toContain("area-suggest-list");
    expect(componentSource).toContain("max-h-[288px]");
    expect(componentSource).toContain("bg-gradient-to-t from-white");
    const css = read("../src/app/globals.css");
    expect(css).toContain(".area-suggest-list::-webkit-scrollbar-thumb");
  });
});
