// لعبة نافذة الاشتراك (كرة سلة): تفعيلها مستقل تماماً عن اشتراك الفوتر.
// نسبة واحدة ثابتة من الأدمن عند إحراز أي سلة، ونسبة حالة عدم إحراز أي
// سلة (افتراضي 5%)، وكلتاهما من الأدمن:
// promotions.subscriberGame = { enabled, percent, missPercent, firstOrderOnly }.
// لا تزيد النسبة بعدد السلات.

export const GAME_ATTEMPTS = 3;
export const DEFAULT_MISS_PERCENT = 5;
export const GAME_DISMISS_COOLDOWN_MS = 0; // لا تهدئة: من لم يسجل تظهر له في الزيارة التالية
export const GAME_STORAGE_KEY = "wind-subscriber-game";

// توقيت فتح نافذة اللعبة: أول لحظة مرشحة للفتح، والسكون المطلوب قبلها،
// وأقصى تأخير ممكن. الفتح على ضغطة العميل بيبلعها (الضغطة تقع على طبقة
// النافذة فلا يحصل شيء)، فنؤجل الفتح لأول سكون بحد أقصى محدد.
export const GAME_SHOW_DELAY_MS = 6000;
export const GAME_QUIET_MS = 1500;
export const GAME_SHOW_MAX_DELAY_MS = 12000;

/**
 * قرار فتح النافذة: 0 = افتح الآن، وأي رقم أكبر = استنى قد كده مللي ثانية.
 * تُفتح بعد سكون كامل، أو عند بلوغ أقصى تأخير حتى لو العميل لسه بيتفاعل،
 * فالنافذة تظهر لكل زائر مهما كان نشطاً.
 */
export function gameShowDecision(now, armedAt, lastInteractionAt, quietMs = GAME_QUIET_MS, maxDelayMs = GAME_SHOW_MAX_DELAY_MS) {
  const sinceArmed = Math.max(0, now - armedAt);
  if (sinceArmed >= maxDelayMs) return 0;
  const sinceInteraction = now - (lastInteractionAt || 0);
  if (sinceInteraction >= quietMs) return 0;
  return Math.max(1, Math.min(quietMs - sinceInteraction, maxDelayMs - sinceArmed));
}

/** إعدادات اللعبة من إعدادات العروض — مستقلة عن تفعيل اشتراك الفوتر. */
export function normalizeGameSettings(promotions) {
  const promos = promotions || {};
  const raw = promos.subscriberGame && typeof promos.subscriberGame === "object"
    ? promos.subscriberGame
    : {};
  // نسبة الفوز من إعدادات اللعبة وحدها — لا علاقة لها بأي خصم اشتراك آخر.
  const percentRaw = Number(raw.percent);
  const percent = Number.isFinite(percentRaw) && percentRaw > 0 && percentRaw <= 100
    ? percentRaw
    : 0;
  const missRaw = Number(raw.missPercent);
  const missPercent = Number.isFinite(missRaw) && missRaw >= 0
    ? Math.min(missRaw, percent || missRaw)
    : Math.min(DEFAULT_MISS_PERCENT, percent || DEFAULT_MISS_PERCENT);
  return {
    // تفعيل صريح من الأدمن فقط، بمعزل عن اشتراك الفوتر.
    enabled: raw.enabled === true && percent > 0,
    percent,
    basePercent: percent,
    missPercent,
    firstOrderOnly: raw.firstOrderOnly !== false,
  };
}

/** نسبة الخصم: أي سلة = النسبة الثابتة، وعدم إحراز أي سلة = نسبة الإخفاق. */
export function percentForScore(score, { basePercent, percent, missPercent }) {
  const win = Math.max(0, Number(percent ?? basePercent) || 0);
  const miss = Math.min(Math.max(0, Number(missPercent) || 0), win || Number(missPercent) || 0);
  const s = Math.max(0, Math.min(GAME_ATTEMPTS, Math.floor(Number(score) || 0)));
  return s > 0 ? win : miss;
}

/** هل تظهر النافذة؟ لا لمن اشترك أبداً، ومن لم يسجل تظهر له في الزيارة التالية. */
export function shouldShowGame(state) {
  if (!state || typeof state !== "object") return true;
  return !state.subscribed;
}

/** مشترك سابق (لعبة أو فوتر): لا خصم ثانٍ ولا نتيجة جديدة. */
export function isExistingSubscriber(existing) {
  return Boolean(existing && existing.status !== "unsubscribed" && (existing.email || existing.source || existing.gameScore !== undefined));
}

/** رقم موبايل مصري: 11 رقماً يبدأ بـ 01. يقبل الأرقام العربية وكود
 * مصر بأي صيغة شائعة (+20 / 0020 / 20، مع صفر البداية أو بدونه) ويعيد
 * الصيغة المحلية الموحدة 01xxxxxxxxx دائماً — هي نفسها مفتاح الحفظ
 * ومنع التكرار، والتتبع يحوّلها لصيغة E.164 عند الإرسال. */
export function normalizeEgyptPhone(raw) {
  const arabic = "٠١٢٣٤٥٦٧٨٩";
  let digits = String(raw ?? "")
    .replace(/[٠-٩]/g, (d) => String(arabic.indexOf(d)))
    .replace(/\D/g, "");
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && (digits.length === 12 || digits.length === 13)) digits = digits.slice(2);
  if (/^1\d{9}$/.test(digits)) digits = `0${digits}`;
  return /^01\d{9}$/.test(digits) ? digits : null;
}

/**
 * نوع علامة الجهاز: بلا اشتراك، أو علامة قديمة بلا بريد (قبل ربط
 * العلامة بالبريد — لا يمكن التحقق من حذفها من السيرفر)، أو علامة
 * تحمل بريداً يمكن فحص بقاء اشتراكه.
 */
export function markerKind(state, cookieSubscribed) {
  const email = String(state?.subscribedEmail || "").toLowerCase().trim();
  if (state?.subscribed && email) return { kind: "email", email };
  if (state?.subscribed || cookieSubscribed) return { kind: "legacy", email: null };
  return { kind: "none", email: null };
}
