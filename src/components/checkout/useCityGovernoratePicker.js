"use client";

// ============================================
// 🔗 CITY + GOVERNORATE PICKER — نفس قواعد الشيك آوت في مكان واحد
// ============================================
//
// حقل المدينة/المنطقة في الشيك آوت كان القواعد بتاعته مكتوبة جوه الصفحة.
// الملف ده بيجمعها في هوك واحد بيستخدمه الشيك آوت وفورم الطلب اليدوي
// وعنوان الحساب، عشان ما يبقاش فيه تنفيذ تاني بيتفرّع عن الأول:
//
//   • البحث في كل المحافظات (نفس مسار الشيك آوت)، وكل اقتراح معاه محافظته.
//   • اختيار منطقة بيكتب اسمها ويحدد محافظتها مع بعض.
//   • تغيير المحافظة بعد اختيار منطقة بيمسح المنطقة ويطلّع نفس تنبيه
//     الشيك آوت (cityAfterGovernorateChange) — النص اللي كتبه العميل
//     بنفسه ما بيتمسحش.
//   • الفشل صامت: لو النداء وقع، الحقل يفضل نص حر عادي والحفظ ما يتأثرش.
//
// القواعد نفسها (مسح المدينة + التنبيه) في src/lib/checkoutCityClear.js،
// فمفيش نسخة تانية من المنطق هنا.

import { useCallback, useState } from "react";
import { CITY_CLEARED_NOTE, cityAfterGovernorateChange } from "@/lib/checkoutCityClear";
import { governorateReallyChanged } from "@/lib/checkoutShippingNote";
import { useAreaSearch } from "@/components/checkout/AreaSuggestions";

export { CITY_CLEARED_NOTE };

export function useCityGovernoratePicker({
  city = "",
  governorate = "",
  onCityChange = () => {},
  onGovernorateChange = () => {},
  endpoint = "/api/bosta/area-search",
  fallbackEndpoint = "",
  limit = 0,
  enabled = true,
} = {}) {
  const [cityFromPick, setCityFromPick] = useState(false);
  const [note, setNote] = useState("");

  const areaSearch = useAreaSearch({
    value: enabled ? city : "",
    endpoint,
    fallbackEndpoint,
    limit,
    // تأكيد النص زي ما هو: بيتحسب نص العميل نفسه، فما فيش مسح عند تغيير المحافظة.
    onConfirm: () => {
      setCityFromPick(false);
      setNote("");
    },
    onPick: (area) => {
      const name = String(area?.name || "");
      const picked = String(area?.governorate || "");
      if (name) onCityChange(name);
      if (picked && governorateReallyChanged(governorate, picked)) onGovernorateChange(picked);
      setCityFromPick(Boolean(name));
      setNote("");
    },
  });

  // تغيير المحافظة بالكتابة أو الاختيار: نفس قاعدة الشيك آوت بالحرف.
  const changeGovernorate = useCallback(
    (value) => {
      const cleared = cityAfterGovernorateChange({
        city,
        cityFromPick,
        changed: governorateReallyChanged(governorate, value),
      });
      if (cleared.city !== city) onCityChange(cleared.city);
      setCityFromPick(cleared.cityFromPick);
      setNote(cleared.showNote ? CITY_CLEARED_NOTE : "");
      onGovernorateChange(value);
    },
    [city, cityFromPick, governorate, onCityChange, onGovernorateChange],
  );

  // إعادة ضبط حالة "النص جه من اختيار": بتتنادى لما الشيت يتفتح على صف
  // تاني، عشان حالة صف ما تتسرّبش لصف آخر.
  const resetPick = useCallback(() => {
    setCityFromPick(false);
    setNote("");
  }, []);

  // أي كتابة في الحقل: النص بقى نص العميل، والتنبيه يختفي.
  const inputProps = {
    ...areaSearch.inputProps,
    onChange: (event) => {
      onCityChange(event.target.value);
      setCityFromPick(false);
      setNote("");
    },
  };

  return {
    inputProps,
    containerRef: areaSearch.containerRef,
    confirmProps: areaSearch.confirmProps,
    panelProps: areaSearch.panelProps,
    changeGovernorate,
    resetPick,
    note: note && !String(city || "").trim() ? note : "",
    clearNote: () => setNote(""),
  };
}
