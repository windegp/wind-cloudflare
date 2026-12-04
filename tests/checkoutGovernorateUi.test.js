// Checkout UI guards: Cairo is the default governorate, area search always spans all
// governorates, a pick switches the governorate, the pay line shows the chosen method,
// and the suggestion box is inline, closes on outside tap and has a close row.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getPayLine, PAY_LINE_VALUES } from "../src/lib/checkoutPayLine";
import { areaCountLabel } from "../src/components/checkout/AreaSuggestions";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../src/app/checkout/page.js");
const component = read("../src/components/checkout/AreaSuggestions.jsx");
const route = read("../src/app/api/bosta/area-search/route.js");

describe("pay line", () => {
  it("uses the approved wording, with the InstaPay spelling إنستا باي", () => {
    expect(getPayLine("cod").text).toBe("طريقة الدفع: عند الاستلام");
    expect(getPayLine("card").text).toBe("طريقة الدفع: بطاقة ائتمانية");
    expect(getPayLine("instapay").text).toBe("طريقة الدفع: إنستا باي");
    expect(getPayLine("other")).toBeNull();
    expect(Object.keys(PAY_LINE_VALUES)).toEqual(["cod", "card", "instapay"]);
  });

  it("sits above the submit button and COD stays preselected", () => {
    expect(page.indexOf('data-testid="pay-method-line"')).toBeGreaterThan(-1);
    expect(page.indexOf('data-testid="pay-method-line"')).toBeLessThan(page.indexOf("{/* SUBMIT BUTTON */}"));
    expect(page).toContain("useState('cod')");
  });
});

describe("governorate default and pick behavior", () => {
  it("defaults to القاهرة with no placeholder, no required error and no submit block", () => {
    expect(page).toContain("governorate: 'القاهرة',");
    expect(page).not.toContain("disabled>المحافظة");
    expect(page).not.toContain("errors.governorate");
    expect(page).not.toContain("governorateMissing");
  });

  it("keeps the shipping note text unchanged and quotes from the start", () => {
    expect(read("../src/lib/checkoutShippingNote.js")).toContain('"تم تحديث سعر الشحن بناءً على محافظتك"');
    expect(page).toContain("livePhoneDigits.length >= 11;");
    expect(page).not.toContain("Boolean(String(formData.governorate");
  });

  it("a picked row sets the city and switches the governorate, then re-quotes", () => {
    expect(page).toContain("governorate: governorate || prev.governorate,");
    expect(page).toContain("beginGovernorateRequote(formData.governorate, shownShipping);");
    expect(page).toContain("setSelectedGovernorate(governorate);");
  });

  it("does not clear the city when the governorate select changes", () => {
    expect(page).not.toContain("{ city: '' }");
  });

  it("search is never scoped to the selected governorate and shows max 5", () => {
    expect(page).not.toContain("scopeToGovernorate");
    expect(page).not.toContain("governorate: formData.governorate,\n    limit");
    expect(page).not.toContain("limit: 5,");
    expect(route).not.toContain("scope");
    expect(component).not.toContain("scopeToGovernorate");
    expect(component).not.toContain("لا توجد");
  });

  it("does not touch the quote endpoint, token or payment code", () => {
    expect(page).toContain('fetchWithTimeout("/api/checkout-quote"');
    expect(page).toContain("governorate: formData.governorate,");
  });
});

describe("suggestion box", () => {
  it("applies a suggestion only on a tap or Enter on a highlighted row", () => {
    expect((component.match(/\bpick\(/g) || []).length).toBe(1);
    expect(component).toContain('event.key === "Enter" && visible && highlight >= 0 && items[highlight]');
    expect(component).toContain("onClick={() => onPick?.(area)}");
  });

  it("closes on any pointer or touch down outside the field and list", () => {
    expect(component).toContain('document.addEventListener("pointerdown", onDown, true)');
    expect(component).toContain('document.addEventListener("touchstart", onDown, true)');
    expect(component).toContain("box.contains(event.target)");
    expect(page).toContain("ref={areaSearch.containerRef}");
  });

  it("keeps the إغلاق row (closes only) and has the in-field check (confirms the text as the customer's own)", () => {
    expect(component).toContain('data-testid="area-suggest-close"');
    expect(component).toContain('AREA_CLOSE_LABEL = "إغلاق"');
    expect(component).toContain("onClose: close,");
    const closeFn = component.slice(component.indexOf("const close = () => {"), component.indexOf("const confirmText = () => {"));
    expect(closeFn).not.toContain("onConfirmRef");
    expect(closeFn).not.toContain("onPickRef");
    expect(component).toContain('data-testid="area-confirm"');
    expect(component).toContain("visible: visible && query.length > 0");
    const confirm = component.slice(component.indexOf("const confirmText = () => {"), component.indexOf("const pick = (area)"));
    expect(confirm).toContain("onConfirmRef.current?.(query)");
    expect(confirm).toContain("close();");
    expect(confirm).not.toContain("onPickRef");
    expect(page).toContain("onConfirm: () => { setCityFromPick(false);");
    expect(page).toContain("<AreaConfirmButton {...areaSearch.confirmProps} />");
    expect(page).toContain("py-3 pl-10");
  });

  it("reopens on tap/focus, closes when the text is cleared, and is inline", () => {
    expect(component).toContain("onClick: () => setOpen(true)");
    expect(component).toContain("const active = query.length >= MIN_QUERY;");
    expect(component).toContain('scrollIntoView({ block: "nearest"');
    expect(page).toContain("<AreaSuggestions {...areaSearch.panelProps} inline selectedGovernorate={formData.governorate} />");
  });

  it("header says كل المحافظات and the count uses Arabic number rules", () => {
    expect(component).toContain('governorateLabel || "كل المحافظات"');
    expect(areaCountLabel(1)).toBe("منطقة واحدة");
    expect(areaCountLabel(2)).toBe("منطقتان");
    expect(areaCountLabel(3)).toBe("3 مناطق");
    expect(areaCountLabel(5)).toBe("5 مناطق");
    expect(areaCountLabel(10)).toBe("10 مناطق");
    expect(areaCountLabel(11)).toBe("11 منطقة");
  });
});

describe("scrollable list and other-governorate note", () => {
  it("uses the approved note, shown only when a suggestion is from another governorate", async () => {
    const { AREA_OTHER_GOVERNORATE_NOTE } = await import("../src/components/checkout/AreaSuggestions");
    expect(AREA_OTHER_GOVERNORATE_NOTE).toBe("اختيار مدينة من محافظة أخرى سيغيّر المحافظة");
    expect(component).toContain("area.governorate !== selectedGovernorate");
    expect(page).toContain("selectedGovernorate={formData.governorate}");
  });
  it("keeps a fixed max height with scrolling, and nothing but the list inside the scroll area", () => {
    expect(component).toContain("max-h-[288px]");
    expect(component).toContain("overflow-y-auto");
  });
  it("sends no limit from the checkout page", () => {
    expect(page).not.toMatch(/useAreaSearch\(\{[^}]*limit:/s);
  });
});
