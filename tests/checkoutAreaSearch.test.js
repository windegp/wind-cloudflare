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
    expect(pageSource).toContain("<AreaSuggestions {...areaSearch.panelProps} inline governorateLabel={formData.governorate} />");
  });

  it("fills the governorate from the picked area", () => {
    expect(pageSource).toContain("const governorate = String(area?.governorate || \"\");");
    expect(pageSource).toContain("setSelectedGovernorate(governorate);");
    expect(pageSource).toContain("beginGovernorateRequote(formData.governorate, shownShipping);");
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
    // الخيار الوحيد المعطّل هو عنوان "المحافظة" الفاضي؛ المحافظات نفسها قابلة للاختيار
    expect(block).toContain('<option value="" disabled>المحافظة</option>');
    expect(block.replace('<option value="" disabled>المحافظة</option>', "")).not.toContain("disabled");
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

  it("keeps Bosta ids out of the browser (the server resolves them for the order)", () => {
    expect(pageSource).not.toContain("bostaAreaDistrictId");
    expect(componentSource).not.toContain("districtId");
    expect(pageSource).not.toContain("districtId");
  });
});

describe("suggestions never block the customer", () => {
  it("shows no 'not found' message in the component", () => {
    // الاستثناء الوحيد: عنوان القايمة البديلة المعتمد ("لا توجد نتائج في X، وهذه مدن من
    // محافظات أخرى")، وبيظهر بس ومعاه صفوف فعلية، مش رسالة "مش لاقي" لوحدها.
    const withoutApprovedHeader = componentSource.replace(/export const AREA_FALLBACK_HEADER[^\n]*\n/, "");
    expect(withoutApprovedHeader).not.toContain("لا توجد");
    expect(withoutApprovedHeader).not.toContain("لا نتائج");
    // الهيدر البديل مرتبط بوجود صفوف: القايمة نفسها بترجع null لو مفيش صفوف
    expect(componentSource).toContain("if (!showSkeleton && items.length === 0) return null;");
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

describe("the open list looks open", () => {
  it("joins the list to the field with a thin gray border and no blue frame", () => {
    expect(componentSource).toContain("area-suggest-panel");
    expect(componentSource).toContain("rounded-b-xl border border-t-0 border-gray-300");
    expect(componentSource).not.toContain("border-2 border-blue-600");
    expect(componentSource).not.toContain("rotate-45");
    expect(componentSource).toContain('index === highlight ? "bg-blue-50"');
  });

  it("highlights the field while the list is open", () => {
    // في الشيك آوت القايمة جوه تدفق الصفحة (inline) فالحقل مايتفصلش عنها؛
    // الكلاس لسه بيتستخدم في الصفحات اللي القايمة فيها طايفة.
    const css = read("../src/app/globals.css");
    expect(css).toContain(".interactive-box.area-field-open");
    expect(css).toContain("#2563eb");
    expect(css).toContain("border-bottom-left-radius: 0");
  });

  it("keeps the blue open border on the manual order page too", () => {
    const adminForm = read("../src/app/admin/orders/new/ManualOrderForm.js");
    expect(adminForm).toContain("ring-2 ring-blue-600");
  });
});

describe("autofill from other sites", () => {
  it("turns autocomplete off and marks the field as not an address form", () => {
    expect(componentSource).toContain('autoComplete: "off"');
    expect(componentSource).toContain('autoCorrect: "off"');
    expect(componentSource).toContain('spellCheck: false');
    expect(componentSource).toContain('"data-form-type": "other"');
  });

  it("selects a prefilled English value on focus so the customer can type over it", () => {
    expect(componentSource).toContain("if (event?.target && isLatinQuery(event.target.value))");
    expect(componentSource).toContain("event.target.select();");
  });

  it("searches with the Arabic alias but never rewrites the field", () => {
    expect(componentSource).toContain("const searchQuery = translateAreaQuery(query);");
    expect(pageSource).toContain("value={formData.city}");
  });

  it("falls back to the current governorate's areas when nothing matches", () => {
    expect(pageSource).toContain("governorate: formData.governorate,");
    expect(componentSource).toContain('params.set("governorate", governorate)');
  });
});
