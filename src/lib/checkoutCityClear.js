// عند تغيير المحافظة يدويًا: لو المدينة اتكتبت باختيار اقتراح بنمسحها ونعرض تنبيه،
// ولو كتبها العميل بنفسه بنسيبها زي ما هي.

export const CITY_CLEARED_NOTE = "قمت بتغيير المحافظة، أدخل المدينة";

export function cityAfterGovernorateChange({ city, cityFromPick, changed }) {
  if (changed && cityFromPick && String(city || "").trim()) {
    return { city: "", cityFromPick: false, showNote: true };
  }
  return { city, cityFromPick: Boolean(cityFromPick), showNote: false };
}
