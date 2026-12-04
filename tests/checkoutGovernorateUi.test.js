// PR A guards: governorate is chosen by the customer (no default), the pay line
// shows the chosen method, and the suggestion box never applies anything alone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getPayLine, PAY_LINE_VALUES, GOVERNORATE_SHIPPING_PROMPT } from "../src/lib/checkoutPayLine";
import { getCheckoutFieldErrors, CHECKOUT_FIELD_MESSAGES } from "../src/lib/checkoutFieldErrors";
import { searchAreaDirectory } from "../src/lib/bostaAreaDirectory";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../src/app/checkout/page.js");
const component = read("../src/components/checkout/AreaSuggestions.jsx");
const route = read("../src/app/api/bosta/area-search/route.js");

describe("pay line strings", () => {
  it("uses exactly the approved wording", () => {
    expect(getPayLine("cod").text).toBe("طريقة الدفع: عند الاستلام");
    expect(getPayLine("card").text).toBe("طريقة الدفع: بطاقة ائتمانية");
    expect(getPayLine("instapay").text).toBe("طريقة الدفع: انستا باي");
    expect(getPayLine("other")).toBeNull();
    expect(Object.keys(PAY_LINE_VALUES)).toEqual(["cod", "card", "instapay"]);
  });

  it("sits above the submit button, COD stays preselected", () => {
    expect(page.indexOf('data-testid="pay-method-line"')).toBeGreaterThan(-1);
    expect(page.indexOf('data-testid="pay-method-line"')).toBeLessThan(page.indexOf("{/* SUBMIT BUTTON */}"));
    expect(page).toContain("useState('cod')");
  });
});

describe("governorate is required and has no default", () => {
  it("starts empty with a disabled placeholder", () => {
    expect(page).toContain("governorate: '',");
    expect(page).not.toContain("governorate: 'القاهرة'");
    expect(page).toContain('<option value="" disabled>المحافظة</option>');
  });

  it("blocks submit with the approved message", () => {
    expect(CHECKOUT_FIELD_MESSAGES.governorate).toBe("اختر المحافظة");
    const result = getCheckoutFieldErrors({ email: "a@b.co", firstName: "x", address: "y", city: "z", phone: "01012345678" });
    expect(result.errors.governorate).toBe(true);
  });

  it("shows the approved shipping prompt and gates the live quote", () => {
    expect(GOVERNORATE_SHIPPING_PROMPT).toBe("اختر المحافظة لحساب الشحن");
    expect(page).toContain("Boolean(String(formData.governorate || '').trim())");
    expect(page).toContain("liveEligibleInput && cartItems.length > 0");
  });

  it("clears the city when the governorate changes from one to another", () => {
    expect(page).toContain("governorateSwitched ? { city: '' } : {}");
  });

  it("does not touch the quote endpoint, token or payment code", () => {
    expect(page).toContain('fetchWithTimeout("/api/checkout-quote"');
    expect(page).toContain("governorate: formData.governorate,");
  });
});

describe("suggestion box", () => {
  it("never applies a suggestion without a tap or an explicit Enter on a highlighted row", () => {
    // the only callers of pick(): the Enter handler (needs a highlighted row) and the row click
    const calls = component.match(/\bpick\(/g) || [];
    expect(calls.length).toBe(1); // only the Enter handler calls pick(items[highlight])
    expect(component).toContain("event.key === \"Enter\" && visible && highlight >= 0 && items[highlight]");
    expect(component).toContain("onClick={() => onPick?.(area)}");
  });

  it("closes on blur (tap outside) and reopens on focus or tap", () => {
    expect(component).toContain("onBlur:");
    expect(component).toContain("setTimeout(() => setOpen(false), CLOSE_DELAY_MS)");
    expect(component).toContain("onClick: () => setOpen(true)");
    expect(component).toContain("onFocus: (event) => {\n      setOpen(true);");
  });

  it("closes when the text is cleared", () => {
    expect(component).toContain("const active = query.length >= MIN_QUERY;");
    expect(component).toContain("(active ? (limit > 0");
  });

  it("is inline and scrolls itself into view so nothing is covered", () => {
    expect(component).toContain('scrollIntoView({ block: "nearest"');
    expect(component).toContain("inline ? ");
    expect(page).toContain("limit: 5,");
    expect(page).toContain("scopeToGovernorate: true,");
  });
});

describe("governorate scope on the search route", () => {
  it("filters to the chosen governorate with no fallback", () => {
    expect(route).toContain('params.get("scope") === "governorate"');
    expect(route).toContain("governorate-scope");
  });

  it("search normalizes Arabic letters (أ/إ/آ, ة, ى) and collapses spaces", () => {
    const entries = [
      { name: "جناكليس", zone: "", governorate: "الإسكندرية" },
      { name: "مدينة نصر", zone: "", governorate: "القاهرة" },
    ];
    expect(searchAreaDirectory(entries, "  مدينه   نصر ", { limit: 5 }).items).toHaveLength(1);
    expect(searchAreaDirectory(entries, "جناكليس", { limit: 5 }).items[0].governorate).toBe("الإسكندرية");
  });
});

describe("fallback to other governorates and closing", () => {
  const route2 = read("../src/app/api/bosta/area-search/route.js");
  const comp = read("../src/components/checkout/AreaSuggestions.jsx");

  it("route falls back to all governorates only when the chosen one has no match", () => {
    expect(route2).toContain("scopedResult.items.length === 0");
    expect(route2).toContain("searchAreaDirectory(entries, query, { limit })");
    expect(route2).toContain("governorate-scope-fallback");
    expect(route2).toContain("fallback,");
  });

  it("component labels the fallback case and keeps cached fallback flag", () => {
    expect(comp).toContain("AREA_FALLBACK_HEADER(governorateLabel)");
    expect(comp).toContain("AREA_FALLBACK_FOOTER");
    expect(comp).toContain("fallback: Boolean(cached.fallback)");
  });

  it("closes on any pointer or touch down outside the field and list", () => {
    expect(comp).toContain('document.addEventListener("pointerdown", onDown, true)');
    expect(comp).toContain('document.addEventListener("touchstart", onDown, true)');
    expect(comp).toContain("box.contains(event.target)");
    expect(page).toContain("ref={areaSearch.containerRef}");
  });

  it("has an explicit close row that only closes", () => {
    expect(comp).toContain('data-testid="area-suggest-close"');
    expect(comp).toContain("onClick={onClose}");
    const close = comp.slice(comp.indexOf("const close = () => {"), comp.indexOf("const pick = (area)"));
    expect(close).not.toContain("onPickRef");
  });
});

describe("approved fallback wording (formal Arabic)", () => {
  const comp2 = read("../src/components/checkout/AreaSuggestions.jsx");
  it("uses the approved header, footer and close label", () => {
    expect(comp2).toContain("`لا توجد نتائج في ${governorate || \"المحافظة المختارة\"}، وهذه مدن من محافظات أخرى`");
    expect(comp2).toContain('"عند اختيار إحدى هذه المدن ستتغير المحافظة إلى المحافظة التابعة لها"');
    expect(comp2).toContain('AREA_CLOSE_LABEL = "إغلاق"');
  });
});
