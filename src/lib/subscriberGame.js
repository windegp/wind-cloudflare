// لعبة نافذة الاشتراك (كرة سلة): تفعيلها مستقل تماماً عن اشتراك الفوتر.
// نسبة واحدة ثابتة من الأدمن عند إحراز أي سلة، ونسبة حالة عدم إحراز أي
// سلة (افتراضي 5%)، وكلتاهما من الأدمن:
// promotions.subscriberGame = { enabled, percent, missPercent, firstOrderOnly }.
// لا تزيد النسبة بعدد السلات.

export const GAME_ATTEMPTS = 3;
export const DEFAULT_MISS_PERCENT = 5;
export const GAME_DISMISS_COOLDOWN_MS = 0; // لا تهدئة: من لم يسجل تظهر له في الزيارة التالية
export const GAME_STORAGE_KEY = "wind-subscriber-game";

// نافذة اللعبة: تظهر بإشارة نية، بحد أقصى ٣ مرات للزائر، وبعد ثالث قفل
// تختفي ٣٠ يوماً. الظهور والأقفال محفوظان للزائر في localStorage، والظهور
// يُحسب مرة واحدة عند العرض الفعلي فلا يزيده الريلود.
export const GAME_VIEWS_KEY = "wind-subscriber-game-views";
export const GAME_SHOWN_VISIT_KEY = "wind-subscriber-game-shown";
export const GAME_MAX_IMPRESSIONS = 3;
export const GAME_BLOCK_DAYS = 30;
export const GAME_BLOCK_MS = GAME_BLOCK_DAYS * 24 * 60 * 60 * 1000;
// توقيت الظهور: أول محاولة بعد ٥ ثواني، بشرط سكون نصف ثانية (فمفيش ضغطة
// بتتاكل)، وسقف ١٥ ثانية لو العميل ما سكنش خالص. وفي السلة منتج: دقيقتين
// سكون. وصفحة الدفع مستثناة تماماً.
export const GAME_SHOW_DELAY_MS = 5000;
export const GAME_QUIET_MS = 500;
export const GAME_HARD_SHOW_MS = 15000;
export const GAME_CART_IDLE_MS = 120000;

/** حالة الظهور محفوظة للزائر: أعداد صحيحة غير سالبة فقط. */
export function normalizeGameViews(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const count = (n) => {
    const num = Number(n);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
  };
  return {
    impressions: count(v.impressions),
    dismissals: count(v.dismissals),
    lastImpressionAt: count(v.lastImpressionAt),
    lastDismissedAt: count(v.lastDismissedAt),
    blockedUntil: count(v.blockedUntil),
  };
}

/** بعد انتهاء الحجب تبدأ دورة جديدة: العداد يرجع من الصفر والعرضة لسه حية. */
export function gameViewCycle(raw, now) {
  const v = normalizeGameViews(raw);
  if (v.blockedUntil > 0 && v.blockedUntil <= now) {
    return { ...v, impressions: 0, dismissals: 0, blockedUntil: 0 };
  }
  return v;
}

/**
 * هل يجوز عرض النافذة الآن؟ (قبل إشارة النية)
 * subscribed = مشترك فلا تظهر أبداً، cart = في السلة منتج فلا تظهر،
 * blocked = بعد ثالث قفل فلا تظهر قبل ٣٠ يوماً، visit = ظهرت في الزيارة.
 */
export function gameShowGate({ views, now, subscribed = false, shownThisVisit = false }) {
  if (subscribed) return { allowed: false, reason: "subscribed" };
  const v = gameViewCycle(views, now);
  if (v.blockedUntil > now) return { allowed: false, reason: "blocked", until: v.blockedUntil };
  if (v.dismissals >= GAME_MAX_IMPRESSIONS) return { allowed: false, reason: "blocked", until: v.blockedUntil };
  // ظهور واحد لكل زيارة: الزيارة الواحدة لا تستهلك أكتر من ظهور.
  if (shownThisVisit) return { allowed: false, reason: "visit" };
  return { allowed: true, reason: "ok" };
}

/** عرض واحد: يزيد عدد الظهور فقط، ولا يمس عدد الأقفال. */
export function recordGameImpression(raw, now) {
  const v = gameViewCycle(raw, now);
  return { ...v, impressions: v.impressions + 1, lastImpressionAt: now };
}

/** قفل من غير اشتراك: يزيد عدد الأقفال، وبعد الثالث يحجب ٣٠ يوماً. */
export function recordGameDismissal(raw, now) {
  const v = gameViewCycle(raw, now);
  const dismissals = v.dismissals + 1;
  return {
    ...v,
    dismissals,
    lastDismissedAt: now,
    blockedUntil: dismissals >= GAME_MAX_IMPRESSIONS ? now + GAME_BLOCK_MS : v.blockedUntil,
  };
}

/**
 * لحظة الظهور:
 * - نية الخروج (ديسكتوب) فوراً.
 * - زائر عادي: بعد ٥ ثواني من التحميل، بشرط سكون نصف ثانية، وسقف ١٥ ثانية.
 * - في السلة منتج: بعد دقيقتين سكون (ونية الخروج تفتحها فوراً).
 * - صفحة الدفع: ما تظهرش خالص (المكوّن بيستثنيها قبل ما يوصل هنا).
 */
export function gameIntentReached({ exitIntent = false, dwellMs = 0, quietMs = 0, cartHasItems = false }) {
  // نية الخروج آخر شبكة قبل ما يسيب الموقع، وبتفتحها فوراً حتى لو في السلة حاجة.
  if (exitIntent) return true;
  if (cartHasItems) return quietMs >= GAME_CART_IDLE_MS;
  if (dwellMs >= GAME_HARD_SHOW_MS) return true;
  return dwellMs >= GAME_SHOW_DELAY_MS && quietMs >= GAME_QUIET_MS;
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
