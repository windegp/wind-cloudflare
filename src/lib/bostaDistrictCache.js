// ============================================
// 🗂️ BOSTA DISTRICT CACHE — كاش قوائم أحياء بوسطة (سيرفر)
// ============================================
//
// قوائم بوسطة (zone + district لكل مدينة) عامة وبتتغير نادرًا. بدل نداء
// بوسطة في كل فتح للمنتقي:
//   - نسخة طازجة (أحدث من FRESH_MS) تتخدم من الذاكرة بدون نداء.
//   - لو انتهت، نجيب من بوسطة ونحدّث الكاش.
//   - لو بوسطة وقعت أو رجّعت رد غلط، نخدم آخر نسخة ناجحة (حتى
//     STALE_MAX_MS) ونعلّمها stale بدل ما المنتقي يفشل.
//   - نداءان متزامنان لنفس المدينة يتشاركوا نداء واحد.
// الكاش في ذاكرة العملية: على Cloudflare كل isolate له كاش خاص
// ويتصفّر عند إعادة تشغيله — فهو تسريع وحماية من الوقوع، مش تخزين
// دائم.

import { BOSTA_API_BASE } from "@/lib/bostaSend";

export const BOSTA_DISTRICTS_FRESH_MS = 6 * 60 * 60 * 1000;
export const BOSTA_DISTRICTS_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

const cache = new Map(); // cityId -> { districts, at }
const inflight = new Map(); // cityId -> Promise<districts>

export class BostaDistrictsUnavailable extends Error {
  constructor() {
    super("bosta_unavailable");
    this.name = "BostaDistrictsUnavailable";
  }
}

export function resetBostaDistrictCache() {
  cache.clear();
  inflight.clear();
}

function mapRows(body) {
  const rows = Array.isArray(body?.data) ? body.data : [];
  return rows
    .filter((row) => row && row.dropOffAvailability !== false)
    .map((row) => ({
      zoneId: String(row.zoneId || ""),
      zoneName: String(row.zoneName || ""),
      zoneOtherName: String(row.zoneOtherName || ""),
      districtId: String(row.districtId || ""),
      districtName: String(row.districtName || ""),
      districtOtherName: String(row.districtOtherName || ""),
    }))
    .filter((row) => row.zoneId && row.districtId);
}

async function fetchFromBosta(cityId, fetchImpl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await (fetchImpl || fetch)(
      `${BOSTA_API_BASE}/cities/${encodeURIComponent(cityId)}/districts`,
      { signal: controller.signal },
    );
    if (!response.ok) throw new BostaDistrictsUnavailable();
    const body = await response.json().catch(() => null);
    if (!body || !Array.isArray(body.data)) throw new BostaDistrictsUnavailable();
    return mapRows(body);
  } catch (error) {
    if (error instanceof BostaDistrictsUnavailable) throw error;
    throw new BostaDistrictsUnavailable();
  } finally {
    clearTimeout(timeout);
  }
}

// يرجع { districts, source } حيث source: "fresh" (من بوسطة دلوقتي) أو
// "cache" (كاش طازج) أو "stale" (بوسطة مش متاحة، نسخة أقدم).
// يرمي BostaDistrictsUnavailable لو مفيش بيانات خالص.
export async function getBostaDistricts(cityId, { fetchImpl, now = Date.now } = {}) {
  const key = String(cityId);
  const entry = cache.get(key);
  const age = entry ? now() - entry.at : Infinity;
  if (entry && age < BOSTA_DISTRICTS_FRESH_MS) {
    return { districts: entry.districts, source: "cache" };
  }

  let pending = inflight.get(key);
  if (!pending) {
    pending = fetchFromBosta(key, fetchImpl).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  try {
    const districts = await pending;
    // قائمة فاضية مش بنخزنها: غالبًا رد ناقص، ومش عايزين نحجب قائمة سليمة.
    if (!districts.length) {
      if (entry && age < BOSTA_DISTRICTS_STALE_MAX_MS) {
        return { districts: entry.districts, source: "stale" };
      }
      return { districts, source: "fresh" };
    }
    cache.set(key, { districts, at: now() });
    return { districts, source: "fresh" };
  } catch (error) {
    if (entry && age < BOSTA_DISTRICTS_STALE_MAX_MS) {
      return { districts: entry.districts, source: "stale" };
    }
    throw error;
  }
}
