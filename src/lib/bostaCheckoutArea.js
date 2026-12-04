// ============================================
// 📍 BOSTA AREA ID ON THE ORDER — كود منطقة بوسطة على الطلب
// ============================================
//
// لما العميل يختار منطقة من القايمة، الحقل بيكتب اسمها بالظبط. هنا
// السيرفر بيدوّر على نفس الاسم في فهرس بوسطة جوه نفس المحافظة، ولو لقاه
// بيحفظ معرّفات المدينة/المنطقة/الحي على الطلب جنب النصوص. الإرسال
// لبوسطة (send-to-bosta) بيستخدم المعرّفات المحفوظة مباشرة بدل تخمين
// النص.
//
// - المعرّفات بتتحدد على السيرفر بس، المتصفح مبيبعتش ولا بيشوف أي معرّف.
// - لو الاسم اتعدّل بعد الاختيار أو مش مطابق حرفيًا لمنطقة في المحافظة
//   دي، ما بيتحفظش معرّف والطلب بيمشي على المطابقة القديمة.
// - أي فشل (بوسطة واقعة، مهلة) بيرجّع null: الطلب بيتحفظ عادي من غير
//   معرّفات. مفيش حاجة هنا بتمنع أو تأخّر إنشاء الطلب أكتر من المهلة.

import { getAreaDirectory } from "@/lib/bostaAreaDirectory";
import { normalizeAreaQuery } from "@/lib/bostaAreaSearch";
import { bostaAreaFields, findBostaCityById, storedBostaArea } from "@/lib/bostaZones";

export const AREA_LOOKUP_TIMEOUT_MS = 2500;

export function findPickedArea(entries, { city, governorate } = {}) {
  const wanted = normalizeAreaQuery(city);
  const province = String(governorate || "").trim();
  if (!wanted || !province || !Array.isArray(entries)) return null;
  const matches = entries.filter(
    (entry) => entry.governorate === province && normalizeAreaQuery(entry.name) === wanted,
  );
  // مطابقة واحدة بس: صفر أو أكتر من حي بنفس الاسم = مفيش تخمين.
  const districtIds = new Set(matches.map((entry) => entry.districtId));
  if (matches.length === 0 || districtIds.size !== 1) return null;
  const match = matches[0];
  const cityInfo = findBostaCityById(match.cityId);
  if (!cityInfo || !match.zoneId || !match.districtId) return null;
  return {
    cityId: cityInfo.cityId,
    cityName: cityInfo.name,
    zoneId: match.zoneId,
    zoneName: match.zone || null,
    districtId: match.districtId,
    districtName: match.name || null,
  };
}

// بيرجّع منطقة بوسطة (cityId/zoneId/districtId) أو null. مبيرميش أخطاء أبدًا.
export async function resolveDirectoryArea(
  { city, governorate } = {},
  { getDirectory = getAreaDirectory, timeoutMs = AREA_LOOKUP_TIMEOUT_MS } = {},
) {
  if (!normalizeAreaQuery(city) || !String(governorate || "").trim()) return null;
  let timer;
  try {
    const entries = await Promise.race([
      getDirectory(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return findPickedArea(entries, { city, governorate });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// بيرجّع حقول الطلب (bostaArea*) أو null. مبيرميش أخطاء أبدًا.
export async function resolveCheckoutBostaArea(place, options) {
  const area = await resolveDirectoryArea(place, options);
  return area ? bostaAreaFields(area, "customer") : null;
}

// آخر فلتر قبل الكتابة على الطلب: بيعيد بناء الحقول من القيم المقبولة بس
// (مدينة بوسطة معروفة ومعرّفات بشكل سليم)، ويتجاهل أي حاجة تانية.
export function sanitizeBostaAreaFields(fields) {
  const area = storedBostaArea(fields);
  if (!area) return {};
  return bostaAreaFields(area, "customer");
}
