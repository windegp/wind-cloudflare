// The admin manual order page: area first, governorate filled in from the
// picked area. The governorate stays an ordinary editable text field, and
// nothing about the order, its pricing or its persistence changes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const formSource = readFileSync(
  new URL("../src/app/admin/orders/new/ManualOrderForm.js", import.meta.url),
  "utf8",
);
const fieldSource = readFileSync(
  new URL("../src/components/checkout/AreaSuggestions.jsx", import.meta.url),
  "utf8",
);
const pageSource = readFileSync(
  new URL("../src/app/admin/orders/new/page.js", import.meta.url),
  "utf8",
);
const manualOrderSource = readFileSync(new URL("../src/lib/manualOrder.js", import.meta.url), "utf8");
const durableSource = readFileSync(new URL("../src/lib/durableCheckout.js", import.meta.url), "utf8");
const manualRouteSource = readFileSync(
  new URL("../src/app/api/admin/orders/manual/route.js", import.meta.url),
  "utf8",
);

const cityAt = formSource.indexOf('label="المدينة / المنطقة"');
const governorateAt = formSource.indexOf('label="المحافظة"');
const cityBlock = formSource.slice(cityAt, governorateAt);

describe("admin manual order — area then governorate", () => {
  it("asks for the area before the governorate", () => {
    expect(cityAt).toBeGreaterThan(-1);
    expect(governorateAt).toBeGreaterThan(cityAt);
  });

  it("searches every governorate through the admin route", () => {
    expect(fieldSource).toContain("DEFAULT_AREA_SEARCH_ENDPOINT = \"/api/admin/bosta/area-search\"");
    expect(fieldSource).toContain("const MIN_QUERY = 2;");
    expect(formSource).toContain('from "@/components/checkout/AreaSuggestions";');
    expect(formSource).toContain("AreaSuggestions");
    expect(formSource).toContain("useCityGovernoratePicker");
    expect(formSource).toContain("useCityGovernoratePicker({");
    expect(formSource).toContain("city: values.city || \"\"");
  });

  it("stops using the single-governorate checkout picker", () => {
    expect(formSource).not.toContain("CityAreaSuggestions");
    expect(formSource).not.toContain("useCityAreaSuggestions");
  });

  it("sets the area and the governorate together when staff pick a suggestion", () => {
    // القاعدة في الهوك المشترك (نفس الشيك آوت): الاختيار بيكتب المنطقة
    // ويحدد المحافظة، والفورم بيوصّل التغييرين للحالة.
    expect(formSource).toContain('onCityChange: (value) => onChange("city", value)');
    expect(formSource).toContain('onGovernorateChange: (value) => onChange("governorate", value)');
    const hookSource = readFileSync(
      new URL("../src/components/checkout/useCityGovernoratePicker.js", import.meta.url),
      "utf8",
    );
    expect(hookSource).toContain("if (name) onCityChange(name);");
    expect(hookSource).toContain("onGovernorateChange(picked)");
  });

  it("leaves the governorate editable and free text", () => {
    const block = formSource.slice(governorateAt, governorateAt + 700);
    expect(block).toContain('name="governorate"');
    expect(block).toContain("onChange={(event) => areaSearch.changeGovernorate(event.target.value)}");
    expect(block).toContain("value={values.governorate || \"\"}");
    expect(block).not.toContain("readOnly");
    expect(block).not.toContain("disabled");
    expect(block).not.toContain("required");
  });

  it("keeps the area a free-text field with no not-found state", () => {
    expect(cityBlock).toContain('name="city"');
    expect(cityBlock).toContain('onChange={(event) => onChange("city", event.target.value)}');
    expect(cityBlock).toContain("value={values.city || \"\"}");
    expect(cityBlock).not.toContain("required");
    expect(cityBlock).not.toContain("pattern=");
    expect(fieldSource).toContain("if (!showSkeleton && items.length === 0) return null;");
  });

  it("shows the governorate beside a suggestion and leaves the field alone on no match", () => {
    expect(fieldSource).toContain("area.governorate");
    // فشل البحث أو غياب النتائج: القايمة بتختفي، والمحافظة ما تتغيّرش
    expect(fieldSource).toContain("if (!areas) return;");
    expect(fieldSource).toContain("onPickRef.current?.(area);");
  });

  it("renders the panel outside the field label so a pick cannot re-open it", () => {
    expect(cityBlock).toContain("<AreaSuggestions {...areaSearch.panelProps} />");
    expect(cityBlock.indexOf("<AreaSuggestions")).toBeGreaterThan(cityBlock.indexOf("</Field>"));
  });

  it("falls back to the public route if the admin route refuses", () => {
    expect(formSource).toContain('fallbackEndpoint: "/api/bosta/area-search"');
    expect(formSource).toContain("governorate: values.governorate || \"\"");
  });

  it("takes no area ids from the browser; the route resolves them on the server", () => {
    expect(manualOrderSource).not.toContain("districtId");
    expect(manualOrderSource).not.toContain("bostaArea");
    expect(manualRouteSource).not.toContain("districtId");
    expect(manualRouteSource).toContain("resolveCheckoutBostaArea");
    expect(pageSource).not.toContain("bostaAreaDistrictId");
  });

  it("only reads from the directory — the route writes nothing", () => {
    const routeSource = readFileSync(
      new URL("../src/app/api/admin/bosta/area-search/route.js", import.meta.url),
      "utf8",
    );
    expect(routeSource).toContain('export async function GET(request)');
    expect(routeSource).not.toContain("export async function POST");
    expect(routeSource).not.toContain("commit(");
    expect(routeSource).toContain('verifyAdminPermission(request, "orders.view")');
  });
});
