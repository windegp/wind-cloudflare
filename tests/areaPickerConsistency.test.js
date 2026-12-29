// حقل المدينة/المنطقة في كل الفورمات: نفس مكوّن اقتراحات بوسطة (نفس المسار
// العام، نفس التأخير، نفس الكاش)، وعلامة النجاح جوّه الحقل لونها أخضر متوسط
// (#16a34a) في الحقل ده بس. النداء الفاشل ما بيمنعش الحفظ: الحقل يفضل نص حر.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const component = read("../src/components/checkout/AreaSuggestions.jsx");
const profileTab = read("../src/app/account/ProfileTab.jsx");
const manualForm = read("../src/app/admin/orders/new/ManualOrderForm.js");
const hook = read("../src/components/checkout/useCityGovernoratePicker.js");
const checkoutPage = read("../src/app/checkout/page.js");
const googleAccount = read("../src/app/account/GoogleAccount.jsx");

describe("علامة النجاح في حقل المدينة", () => {
  it("أخضر متوسط #16a34a", () => {
    const at = component.indexOf("export function AreaConfirmButton");
    const block = component.slice(at);
    expect(block).toContain("text-[#16a34a]");
  });

  it("اللون محصور في مكوّن الحقل، مش لون عام", () => {
    // مرة واحدة بس في المكوّن كله، وجوه علامة النجاح نفسها.
    expect(component.split("text-[#16a34a]").length - 1).toBe(1);
    const at = component.indexOf("export function AreaConfirmButton");
    expect(component.slice(at).split("text-[#16a34a]").length - 1).toBe(1);
    // ومش مستخدم كخلفية أو كلون عام في أي مكان تاني
    expect(component).not.toContain("bg-[#16a34a]");
  });

  it("المكوّن نفسه هو اللي بيترندر في الحقل، مش أيقونة تانية", () => {
    for (const source of [checkoutPage, manualForm, profileTab]) {
      expect(source).toContain("<AreaConfirmButton {...");
    }
  });
});

describe("عنوان الحساب بيستخدم نفس الحقل", () => {
  it("نفس المكوّن ونفس المسار العام", () => {
    expect(profileTab).toContain('from "@/components/checkout/AreaSuggestions";');
    expect(profileTab).toContain("const addressSearch = useCityGovernoratePicker({");
    expect(profileTab).toContain("<AreaSuggestions {...addressSearch.panelProps} inline");
  });

  it("الاختيار بيكتب المنطقة ويحدد المحافظة (نفس قواعد الشيك آوت)", () => {
    expect(hook).toContain("if (name) onCityChange(name);");
    expect(hook).toContain("onGovernorateChange(picked)");
    expect(profileTab).toContain("onGovernorateChange: (value) => setDraft((current) => ({ ...current, governorate: value }))");
  });

  it("تغيير المحافظة بيمسح المنطقة المختارة بنفس تنبيه الشيك آوت", () => {
    expect(hook).toContain("cityAfterGovernorateChange({");
    expect(hook).toContain("governorateReallyChanged(governorate, value)");
    expect(hook).toContain("setNote(cleared.showNote ? CITY_CLEARED_NOTE : \"\")");
    expect(profileTab).toContain("addressSearch.changeGovernorate(event.target.value)");
    expect(manualForm).toContain("areaSearch.changeGovernorate(event.target.value)");
  });

  it("قواعد المسح نفسها من مصدر واحد، مفيش نسخة تانية", () => {
    expect(hook).toContain('from "@/lib/checkoutCityClear"');
    expect(hook).toContain('from "@/lib/checkoutShippingNote"');
    expect(profileTab).not.toContain("cityAfterGovernorateChange");
    expect(manualForm).not.toContain("cityAfterGovernorateChange");
  });

  it("الحفظ لسه بياخد نص الحقل زي ما هو (يعمل لو النداء فشل)", () => {
    expect(profileTab).toContain("city: row?.city || \"\"");
    expect(profileTab).toContain("String(draft.city || \"\").trim()");
    // مفيش شرط جديد على نتيجة البحث قبل الحفظ
    expect(profileTab).not.toContain("areaSearch.panelProps.items.length");
  });
});

describe("فورم الطلب اليدوي ولوحة تعديل الطلب", () => {
  it("الطلب اليدوي فيه علامة النجاح ونفس الاقتراحات", () => {
    expect(manualForm).toContain("AreaConfirmButton");
    expect(manualForm).toContain("useCityGovernoratePicker({");
    expect(manualForm).toContain('fallbackEndpoint: "/api/bosta/area-search"');
  });

  it("المسار العام هو المسار الوحيد للبحث في المكانين", () => {
    expect(hook).toContain('endpoint = "/api/bosta/area-search"');
    expect(manualForm).toContain('fallbackEndpoint: "/api/bosta/area-search"');
  });
});

describe("التكلفة: مفيش نداء لكل ضغطة مفتاح", () => {
  it("تأخير 250ms وأقل عدد حروف 2 وكاش 10 دقايق", () => {
    expect(component).toContain("const SEARCH_DELAY_MS = 250;");
    expect(component).toContain("const MIN_QUERY = 2;");
    expect(component).toContain("const RESULT_TTL_MS = 10 * 60 * 1000;");
  });

  it("مفيش مسار سيرفر جديد للحقل: نفس المسار العام", () => {
    for (const source of [profileTab, manualForm]) {
      expect(source).not.toContain("/api/admin/bosta/area-search");
    }
    expect(googleAccount).toContain('endpoint: "/api/bosta/area-search"');
  });
});

describe("وصولية حقل المدينة في عنوان الحساب", () => {
  it("الحقل له اسم مقروء مش placeholder بس", () => {
    const at = profileTab.indexOf('aria-label="المدينة / المنطقة"');
    expect(at).toBeGreaterThan(-1);
    // الاسم ظاهر للمستخدم كذلك
    expect(profileTab).toContain("<span>المدينة / المنطقة</span>");
  });

  it("مفيش onChange مكرر بيتلغى بالـspread", () => {
    const at = profileTab.indexOf('aria-label="المدينة / المنطقة"');
    const block = profileTab.slice(at, at + 400);
    expect(block).not.toContain("onChange={(event) => setDraft");
    expect(block).toContain("{...addressSearch.inputProps}");
  });

  it("حالة الاختيار بتترجع عند فتح الشيت على صف تاني", () => {
    expect(profileTab).toContain("addressSearch.resetPick();");
    const at = profileTab.indexOf("function openAddressSheet");
    expect(profileTab.slice(at, at + 300)).toContain("addressSearch.resetPick();");
    expect(hook).toContain("const resetPick = useCallback(");
    expect(hook).toContain("setCityFromPick(false);");
  });
});

describe("لمسة حقيقية على اقتراح ما تقفلش القايمة قبل الاختيار", () => {
  it("الحاوية اللي عليها الـref فيها الحقل والعلامة والقايمة", () => {
    // القايمة بتتقفل على أي pointerdown برّه الحاوية: لازم الاقتراح يبقى جواها.
    const at = profileTab.indexOf("ref={addressSearch.containerRef}");
    expect(at).toBeGreaterThan(-1);
    const after = profileTab.slice(at, at + 900);
    expect(after).toContain("<AreaConfirmButton");
    expect(after).toContain("<AreaSuggestions {...addressSearch.panelProps}");
  });

  it("فورم الطلب اليدوي بقى بيوصّل الـref (كان null فكل لمسة كانت بتقفل القايمة)", () => {
    const at = manualForm.indexOf("ref={areaSearch.containerRef}");
    expect(at).toBeGreaterThan(-1);
    const after = manualForm.slice(at, at + 1500);
    expect(after).toContain("<AreaConfirmButton");
    expect(after).toContain("<AreaSuggestions {...areaSearch.panelProps}");
  });

  it("الاقتراح بيتنفّذ على pointerdown/click بعد منع البلور، مش click لوحده", () => {
    expect(component).toContain("onMouseDown={(event) => event.preventDefault()}");
    expect(component).toContain("onClick={() => onPick?.(area)}");
  });
});

describe("تخطيط القايمة على الموبايل", () => {
  it("بتفتح فوق لما مفيش مساحة تحت، والقايمة في حاوية تمرير بارتفاع محدود", () => {
    expect(component).toContain("const [dropUp, setDropUp] = useState(false);");
    expect(component).toContain("spaceBelow < 320 && spaceAbove > spaceBelow");
    expect(component).toContain("max-h-[60vh] overflow-y-auto");
    expect(component).toContain("${dropUp ? \"bottom-full mb-1\" : \"top-full\"}");
  });

  it("الحقل بيتوسّط الشاشة على الموبايل عند الفوكس (قبل ما الكيبورد يغطيه)", () => {
    expect(component).toContain('window.matchMedia?.("(max-width: 640px)")');
    expect(component).toContain('containerRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" })');
  });

  it("الشيك آوت زي ما هو: القايمة inline جوه الصفحة مش طايرة", () => {
    expect(checkoutPage).toContain("<AreaSuggestions {...areaSearch.panelProps} inline");
    expect(component).toContain('"area-suggest-panel mt-1 max-h-[60vh]');
  });
});
