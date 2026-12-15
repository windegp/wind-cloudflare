// لعبة نافذة الاشتراك (كرة سلة): مبنية على نظام خصم المشتركين الحالي.
// النسبة الكاملة = قيمة خصم المشتركين المضبوطة في الأدمن، ونتيجة اللعب
// تحدد النسبة الفعلية، وحالة عدم إحراز أي سلة حالة مخصصة (افتراضي 5%)
// قابلة للضبط من الأدمن: promotions.subscriberGame = { enabled, missPercent }.

import { normalizeSubscriberSettings } from "@/lib/subscriberDiscount";

export const GAME_ATTEMPTS = 3;
export const DEFAULT_MISS_PERCENT = 5;
export const GAME_DISMISS_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
export const GAME_STORAGE_KEY = "wind-subscriber-game";

/** إعدادات اللعبة من إعدادات العروض. تعمل فقط وخصم المشتركين مفعّل بنسبة مئوية. */
export function normalizeGameSettings(promotions) {
  const promos = promotions || {};
  const sub = normalizeSubscriberSettings(promos.subscriberDiscount);
  const raw = promos.subscriberGame && typeof promos.subscriberGame === "object"
    ? promos.subscriberGame
    : {};
  const missRaw = Number(raw.missPercent);
  const missPercent = Number.isFinite(missRaw) && missRaw >= 0
    ? Math.min(missRaw, sub.value || missRaw)
    : Math.min(DEFAULT_MISS_PERCENT, sub.value || DEFAULT_MISS_PERCENT);
  return {
    // مفعّلة افتراضياً ما دام خصم المشتركين مفعّلاً، وقابلة للإيقاف من الأدمن.
    enabled: sub.enabled && sub.type === "percent" && raw.enabled !== false,
    basePercent: sub.type === "percent" ? sub.value : 0,
    missPercent,
  };
}

/** نسبة الخصم حسب عدد السلات (0..3). الأعلى هو نسبة المشتركين الحالية. */
export function percentForScore(score, { basePercent, missPercent }) {
  const base = Math.max(0, Number(basePercent) || 0);
  const miss = Math.min(Math.max(0, Number(missPercent) || 0), base || Number(missPercent) || 0);
  const s = Math.max(0, Math.min(GAME_ATTEMPTS, Math.floor(Number(score) || 0)));
  if (s >= 3) return base;
  if (s === 0) return miss;
  const scaled = Math.ceil(base * (s === 2 ? 0.75 : 0.5));
  return Math.max(miss, Math.min(base, scaled));
}

/** هل تظهر النافذة؟ لا لمن اشترك، ولا قبل انتهاء فترة التهدئة بعد الإغلاق. */
export function shouldShowGame(state, now = Date.now()) {
  if (!state || typeof state !== "object") return true;
  if (state.subscribed) return false;
  const dismissedAt = Number(state.dismissedAt) || 0;
  if (dismissedAt && now - dismissedAt < GAME_DISMISS_COOLDOWN_MS) return false;
  return true;
}

/** رقم موبايل مصري: 11 رقماً يبدأ بـ 01 (يقبل الأرقام العربية و+20). */
export function normalizeEgyptPhone(raw) {
  const arabic = "٠١٢٣٤٥٦٧٨٩";
  let digits = String(raw ?? "")
    .replace(/[٠-٩]/g, (d) => String(arabic.indexOf(d)))
    .replace(/\D/g, "");
  if (digits.startsWith("20") && digits.length === 12) digits = `0${digits.slice(2)}`;
  return /^01\d{9}$/.test(digits) ? digits : null;
}
