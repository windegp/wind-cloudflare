// ============================================
// 🔤 BOSTA AREA NAMES — تحويل صفوف بوسطة لاقتراحات أسماء
// ============================================
//
// بياخد صفوف الكاش (zone + district لكل حي) ويرجّع اللي الشيك آوت
// بيعرضه: اسم المنطقة العربي (وبديل إنجليزي لو مفيش عربي) + اسم الحي
// كسطر تاني.
//
// بعض أسماء بوسطة بتبدأ باسم الحي بين قوسين، مثل
// "(الشروق) كمبوند الحياه رزيدنس". الاسم الكامل هو اللي بيتكتب في حقل
// المدينة، لكن الترتيب بيعتمد على الاسم من غير القوس، وسطر الحي
// الثانوي بيتشال لما يكون مكرر جوه الاسم نفسه.

import { normalizeAreaName } from "@/lib/bostaZones";

function splitCompoundName(name) {
  const match = String(name).match(/^\(([^)]{1,60})\)\s*(.+)$/);
  if (!match) return { core: String(name), prefix: "" };
  return { core: match[2].trim(), prefix: match[1].trim() };
}

export function toAreaSuggestions(districts) {
  const rows = Array.isArray(districts) ? districts : [];
  const seen = new Set();
  const areas = [];
  for (const row of rows) {
    const name = String(row?.districtOtherName || row?.districtName || "").trim();
    if (!name) continue;
    const key = normalizeAreaName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const zone = String(row?.zoneOtherName || row?.zoneName || "").trim();
    const { core, prefix } = splitCompoundName(name);
    const zoneAddsContext = Boolean(zone) && normalizeAreaName(zone) !== normalizeAreaName(prefix || name);
    areas.push({
      name,
      zone: zoneAddsContext ? zone : "",
      sortKey: normalizeAreaName(core),
    });
  }
  return areas
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, "ar") || a.name.localeCompare(b.name, "ar"))
    .map(({ name, zone }) => ({ name, zone }));
}
