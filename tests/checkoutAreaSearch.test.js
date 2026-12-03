// Guards for the checkout city field: free text stays free text, an optional
// pick fills the area and the governorate, and nothing about pricing, the
// quote or order persistence moved.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const pageSource = read("../src/app/checkout/page.js");
const pricingSource = read("../src/lib/serverCheckoutPricing.js");
const durableSource = read("../src/lib/durableCheckout.js");
const componentSource = read("../src/components/checkout/AreaSuggestions.jsx");

describe("checkout city field wiring", () => {
  it("renders the all-governorate suggestions on the city field", () => {
    expect(pageSource).toContain("useAreaSearch({");
    expect(pageSource).toContain('endpoint: "/api/bosta/area-search"');
    expect(pageSource).toContain("<AreaSuggestions {...areaSearch.panelProps} />");
  });

  it("fills the governorate from the picked area", () => {
    expect(pageSource).toContain("const governorate = String(area?.governorate || \"\");");
    expect(pageSource).toContain("setSelectedGovernorate(governorate);");
    expect(pageSource).toContain("beginGovernorateRequote();");
  });

  it("keeps the city a free-text field posted as name=\"city\"", () => {
    const at = pageSource.indexOf('name="city"');
    const block = pageSource.slice(at - 200, at + 900);
    expect(block).toContain("onChange={handleInputChange}");
    expect(block).toContain("value={formData.city}");
    expect(block).toContain('enterKeyHint="next"');
    // مفيش required ولا pattern بيمنع الكتابة الحرة
    expect(block).not.toContain("required");
    expect(block).not.toContain("pattern=");
  });

  it("keeps the governorate editable by the customer", () => {
    const at = pageSource.indexOf('name="governorate"');
    expect(at).toBeGreaterThan(-1);
    const block = pageSource.slice(at - 200, at + 700);
    expect(block).toContain("onChange={handleInputChange}");
    expect(block).toContain("governorates.map");
    expect(block).not.toContain("disabled");
    expect(block).not.toContain("readOnly");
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

  it("still sends the governorate to the quote endpoint", () => {
    expect(pageSource).toContain('fetchWithTimeout("/api/checkout-quote"');
    expect(pageSource).toContain("governorate: formData.governorate,");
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
    expect(pageSource).not.toContain("districtId");
  });
});

describe("suggestions never block the customer", () => {
  it("shows no 'not found' message in the component", () => {
    expect(componentSource).not.toContain("لا توجد");
    expect(componentSource).not.toContain("لا نتائج");
    expect(componentSource).not.toContain("غير موجود");
  });

  it("falls back to free text when the request fails", () => {
    expect(componentSource).toContain(".catch(() => {})");
    expect(componentSource).toContain("if (!areas) return;");
  });

  it("offers a scroll cue: visible scrollbar class, partial row and a fade", () => {
    expect(componentSource).toContain("area-suggest-list");
    expect(componentSource).toContain("max-h-[288px]");
    expect(componentSource).toContain("bg-gradient-to-t from-white");
    const css = read("../src/app/globals.css");
    expect(css).toContain(".area-suggest-list::-webkit-scrollbar-thumb");
  });
});
