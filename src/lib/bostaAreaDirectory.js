// ============================================
// 🔎 BOSTA AREA DIRECTORY — فهرس مناطق كل المحافظات
// ============================================
//
// صفحة الطلب اليدوي محتاجة العميل يكتب/يختار المنطقة، والمحافظة تتحدد
// معاها. البحث جوه محافظة واحدة مش كفاية، فالفهرس ده بيجمع قوايم كل مدن
// بوسطة (28) مرة واحدة في ذاكرة العملية ويخزّنها 6 ساعات — نفس الكاش
// اللي في src/lib/bostaDistrictCache.js لكل مدينة، فالنداءات مش بتتكرر.
//
// كل عنصر في الفهرس:
//   { name, zone, governorate, cityId, zoneId, districtId }
// - governorate: المحافظة اللي المدينة دي تبعها (الساحل الشمالي مدينة
//   بوسطة مالهاش محافظة، فبيتكتب باسمها).
// - المعرّفات بتتضمن هنا للأدمن بس (الشحن لبوسطة محتاجها)، ومفيش أي
//   حاجة منها بتتحفظ على الطلب من الملف ده.
//
// الفشل جزئي: لو مدينة وقعت في بوسطة، باقي المحافظات بتفضل شغالة.

import { getBostaDistricts } from "@/lib/bostaDistrictCache";
import { GOVERNORATE_BOSTA_CITY_IDS, normalizeAreaQuery } from "@/lib/bostaAreaSearch";
import { BOSTA_ALL_CITIES } from "@/lib/bostaZones";

export const AREA_DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000;
export const AREA_DIRECTORY_LIMIT = 30;
// أقل عدد حروف يبدأ عنده البحث. حرف واحد بيرجّع نص المدينة كلها تقريبًا.
export const AREA_DIRECTORY_MIN_QUERY = 2;

// cityId -> اسم المحافظة (أو اسم المدينة لو مالهاش محافظة في الشيك آوت)
const GOVERNORATE_BY_CITY_ID = (() => {
  const map = new Map();
  for (const [governorate, cityId] of Object.entries(GOVERNORATE_BOSTA_CITY_IDS)) {
    map.set(cityId, governorate);
  }
  return map;
})();

export function cityGovernorateLabel(cityId) {
  const id = String(cityId || "");
  const mapped = GOVERNORATE_BY_CITY_ID.get(id);
  if (mapped) return mapped;
  const city = BOSTA_ALL_CITIES.find((entry) => entry.cityId === id);
  if (!city) return "";
  return city.nameAr || city.name || "";
}

function areaName(row) {
  return String(row?.districtOtherName || row?.districtName || "").trim();
}

function zoneName(row) {
  return String(row?.zoneOtherName || row?.zoneName || "").trim();
}

// بيرجّع فهرس منظم: اسم + حي + محافظة + معرّفات، من غير تكرار داخل نفس
// المحافظة (نفس الاسم في محافظتين بيتحفظ مرتين عشان الموظف يفرّق بينهم).
export function toDirectoryEntries(cityId, districts) {
  const governorate = cityGovernorateLabel(cityId);
  const rows = Array.isArray(districts) ? districts : [];
  const seen = new Set();
  const entries = [];
  for (const row of rows) {
    const name = areaName(row);
    if (!name) continue;
    const key = `${normalizeAreaQuery(name)}|${governorate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      name,
      zone: zoneName(row),
      governorate,
      cityId: String(cityId),
      zoneId: String(row?.zoneId || ""),
      districtId: String(row?.districtId || ""),
    });
  }
  return entries;
}

// نداءات بوسطة على دفعات (6 في نفس الوقت) عشان أول بناء للفهرس ما يفتحش
// 28 اتصال مرة واحدة.
async function fetchAllCities({ getDistricts, concurrency = 6 } = {}) {
  const queue = BOSTA_ALL_CITIES.map((city) => city.cityId);
  const entries = [];
  const worker = async () => {
    for (;;) {
      const cityId = queue.shift();
      if (!cityId) return;
      try {
        const { districts } = await getDistricts(cityId);
        entries.push(...toDirectoryEntries(cityId, districts));
      } catch {
        // مدينة وقعت: باقي المحافظات تكفي للبحث دلوقتي.
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()),
  );
  return entries;
}

export async function buildAreaDirectory({ getDistricts = getBostaDistricts } = {}) {
  const entries = await fetchAllCities({ getDistricts });
  return entries.sort(
    (a, b) =>
      a.name.localeCompare(b.name, "ar") ||
      a.governorate.localeCompare(b.governorate, "ar"),
  );
}

let cached = null; // { at, entries }

export function resetAreaDirectoryCache() {
  cached = null;
}

export async function getAreaDirectory({ now = Date.now, build = buildAreaDirectory } = {}) {
  if (cached && now() - cached.at < AREA_DIRECTORY_TTL_MS) return cached.entries;
  const entries = await build();
  cached = { at: now(), entries };
  return entries;
}

// مناطق محافظة واحدة: بتتستخدم لما البحث نفسه ما يرجّعش حاجة (نص إنجليزي
// جاي من تعبئة تلقائية مثلًا) — القايمة تفضل تفتح بمناطق المحافظة الحالية
// بدل ما تختفي، والعميل يكمّل بنفسه.
export function listGovernorateAreas(entries, governorate, { limit = AREA_DIRECTORY_LIMIT } = {}) {
  const wanted = normalizeAreaQuery(governorate);
  if (!wanted) return { items: [], total: 0, truncated: false };
  const matched = (Array.isArray(entries) ? entries : []).filter(
    (entry) => normalizeAreaQuery(entry?.governorate || "") === wanted,
  );
  const max = Number(limit) > 0 ? Math.floor(Number(limit)) : AREA_DIRECTORY_LIMIT;
  return {
    items: matched.slice(0, max),
    total: matched.length,
    truncated: matched.length > max,
  };
}

// بحث: كل كلمة في الاستعلام لازم تظهر في اسم المنطقة أو الحي أو المحافظة.
// بيرجّع { items, total, truncated } — items فاضية معناها مفيش مطابقة،
// والواجهة ساعتها بتسيب المحافظة زي ما هي.
export function searchAreaDirectory(entries, query, { limit = AREA_DIRECTORY_LIMIT } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const normalized = normalizeAreaQuery(query);
  // أقل من حرفين: مفيش بحث. الحرف الواحد بيرجّع نص البلد.
  if (normalized.replace(/ /g, "").length < AREA_DIRECTORY_MIN_QUERY) {
    return { items: [], total: 0, truncated: false };
  }
  const tokens = normalized.split(" ").filter(Boolean);
  const matched = list.filter((entry) => {
    const haystack = normalizeAreaQuery(
      `${entry?.name || ""} ${entry?.zone || ""} ${entry?.governorate || ""}`,
    );
    return tokens.every((token) => haystack.includes(token));
  });
  const max = Number(limit) > 0 ? Math.floor(Number(limit)) : AREA_DIRECTORY_LIMIT;
  return {
    items: matched.slice(0, max),
    total: matched.length,
    truncated: matched.length > max,
  };
}
