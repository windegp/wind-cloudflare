// ============================================
// 🔔 NOTIFICATIONS — كتالوج الأنواع + المنطق المشترك
// ============================================
//
// هذا الملف هو المصدر الوحيد لحقيقة الإشعارات:
//   - كتالوج الأنواع (أيقونة + لون + اسم عربي)
//   - تحقق الحقول (يستخدمه السيرفر قبل أي كتابة)
//   - الفلترة بالوقت والجمهور، والترتيب، وعدّاد غير المقروء
//
// كل الدوال هنا نقية (بدون Firestore وبدون localStorage) عشان تتست
// من غير أي محاكاة للشبكة. الـI/O كله في الـAPI والمكوّنات.

export const NOTIFICATION_TYPES = [
  { key: "offer", label: "عرض", icon: "Tag", color: "#E11D2E" },
  { key: "new_product", label: "منتج جديد", icon: "ShoppingBag", color: "#1A1A1A" },
  { key: "upcoming_product", label: "منتج قادم", icon: "Calendar", color: "#B8860B" },
  { key: "gift", label: "هدية", icon: "Gift", color: "#E86A33" },
  { key: "discount_code", label: "كود خصم", icon: "Ticket", color: "#E11D2E" },
  { key: "subscription", label: "اشتراك", icon: "Mail", color: "#1A1A1A" },
  { key: "product_reservation", label: "حجز منتج قادم", icon: "Package", color: "#B8860B" },
  { key: "news", label: "خبر عام", icon: "Info", color: "#1A1A1A" },
  { key: "game", label: "لعبة", icon: "Gamepad", color: "#6D28D9" },
];

export const NOTIFICATION_TYPE_KEYS = NOTIFICATION_TYPES.map((t) => t.key);

export const TYPE_BY_KEY = NOTIFICATION_TYPES.reduce((acc, t) => {
  acc[t.key] = t;
  return acc;
}, {});

export function typeMeta(key) {
  return TYPE_BY_KEY[key] || { key, label: "إشعار", icon: "Bell", color: "#1A1A1A" };
}

// الجمهور: "الكل" للجميع، والاثنان الآخران متعارضان عمدًا
// (لم يشترِ بعد / عنده أوردر واحد على الأقل).
export const AUDIENCES = [
  { key: "all", label: "الكل" },
  { key: "never_purchased", label: "عميل لم يشترِ بعد" },
  { key: "has_order", label: "عميل عنده أوردر واحد على الأقل" },
];

export const AUDIENCE_KEYS = AUDIENCES.map((a) => a.key);

export const DEFAULT_DURATION_DAYS = 7;
export const MAX_DURATION_DAYS = 30;
export const MAX_ACTIVE_NOTIFICATIONS = 60;
export const MAX_TITLE_LENGTH = 120;
export const MAX_BODY_LENGTH = 500;
export const MAX_CTA_LABEL_LENGTH = 40;
export const MAX_CODE_LENGTH = 40;
export const MAX_ORDER_VALUE = 999;

export const GAME_PRIZE_TYPES = [
  { key: "percent", label: "نسبة خصم %" },
  { key: "fixed", label: "مبلغ ثابت" },
  { key: "product", label: "منتج معيّن" },
  { key: "product_discount", label: "خصم على منتج" },
];

export const GAME_PRIZE_KEYS = GAME_PRIZE_TYPES.map((g) => g.key);

const COUPON_CODE_RE = /^[A-Z0-9_-]{3,40}$/;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isIsoDate(value) {
  if (typeof value !== "string" || !value) return false;
  const time = Date.parse(value);
  return Number.isFinite(time);
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** روابط الأزرار: رابط خارجي http(s) أو مسار داخلي يبدأ بـ "/". */
export function isSafeLink(value) {
  const link = text(value);
  if (!link) return false;
  if (link.startsWith("/") && !link.startsWith("//")) return true;
  return isHttpUrl(link);
}

/**
 * تحقق كامل من إشعار قبل الحفظ. يرجع كود خطأ إنجليزي أو null.
 * نفس القواعد تُطبَّق في الـAPI (سيرفر) وفي صفحة الأدمن (تجربة المستخدم).
 */
export function validateNotification(raw) {
  if (!raw || typeof raw !== "object") return "invalid_notification";

  const type = text(raw.type);
  if (!NOTIFICATION_TYPE_KEYS.includes(type)) return "invalid_type";

  const title = text(raw.title);
  if (!title) return "title_required";
  if (title.length > MAX_TITLE_LENGTH) return "title_too_long";

  const body = text(raw.body);
  if (!body) return "body_required";
  if (body.length > MAX_BODY_LENGTH) return "body_too_long";

  const imageUrl = text(raw.imageUrl);
  if (imageUrl && !isHttpUrl(imageUrl)) return "invalid_image_url";

  const audience = text(raw.audience);
  if (!AUDIENCE_KEYS.includes(audience)) return "invalid_audience";

  if (!isIsoDate(raw.startsAt)) return "invalid_starts_at";
  if (!isIsoDate(raw.endsAt)) return "invalid_ends_at";
  const startsAt = Date.parse(raw.startsAt);
  const endsAt = Date.parse(raw.endsAt);
  if (endsAt <= startsAt) return "invalid_dates";
  if (endsAt - startsAt > MAX_DURATION_DAYS * 86400000) return "duration_too_long";

  if (!Number.isInteger(raw.order) || raw.order < 0 || raw.order > MAX_ORDER_VALUE) {
    return "invalid_order";
  }
  if (typeof raw.active !== "boolean") return "invalid_active";
  if (typeof raw.pinned !== "boolean") return "invalid_pinned";

  const ctaLabel = text(raw.ctaLabel);
  const ctaUrl = text(raw.ctaUrl);
  if (ctaLabel && !ctaUrl) return "cta_url_required";
  if (ctaUrl && !ctaLabel) return "cta_label_required";
  if (ctaLabel.length > MAX_CTA_LABEL_LENGTH) return "cta_label_too_long";
  if (ctaUrl && !isSafeLink(ctaUrl)) return "invalid_cta_url";

  const discountCode = text(raw.discountCode).toUpperCase();
  if (discountCode && !COUPON_CODE_RE.test(discountCode)) return "invalid_discount_code";

  if (type === "game") {
    const game = raw.game || {};
    if (!GAME_PRIZE_KEYS.includes(text(game.prizeType))) return "invalid_prize_type";
    const value = Number(game.value);
    if (!Number.isFinite(value) || value <= 0) return "invalid_prize_value";
    if (text(game.prizeType) === "percent" && value > 100) return "invalid_prize_value";
    if ((text(game.prizeType) === "product" || text(game.prizeType) === "product_discount") &&
        !text(game.productId)) {
      return "prize_product_required";
    }
    const days = Number(game.durationDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_DURATION_DAYS) return "invalid_prize_duration";
  }

  return null;
}

/** يحوّل أي مستند قادم من Firestore إلى شكل موحّد آمن. */
export function normalizeNotification(raw = {}) {
  const type = NOTIFICATION_TYPE_KEYS.includes(raw.type) ? raw.type : "news";
  const game = type === "game" && raw.game
    ? {
        prizeType: GAME_PRIZE_KEYS.includes(raw.game.prizeType) ? raw.game.prizeType : "percent",
        value: Number(raw.game.value) || 0,
        productId: text(raw.game.productId),
        durationDays: Number(raw.game.durationDays) || 1,
      }
    : null;

  return {
    id: text(raw.id),
    type,
    title: text(raw.title),
    body: text(raw.body),
    imageUrl: text(raw.imageUrl),
    ctaLabel: text(raw.ctaLabel),
    ctaUrl: text(raw.ctaUrl),
    discountCode: text(raw.discountCode).toUpperCase(),
    audience: AUDIENCE_KEYS.includes(raw.audience) ? raw.audience : "all",
    startsAt: text(raw.startsAt),
    endsAt: text(raw.endsAt),
    pinned: raw.pinned === true,
    active: raw.active !== false,
    order: Number.isInteger(raw.order) ? raw.order : 100,
    game,
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

/**
 * إشعار حيّ = مفعّل، وبدأ فعلاً، ولسه ما انتهاش.
 * الغياب يعني «مفعّل»: الشكل العام اللي بيوصل للواجهة بيخرج من السيرفر
 * بعد فلترة التفعيل أصلاً، فمينفعش نرفضه لمجرد إن الحقل مش موجود.
 */
export function isLive(notification, now = Date.now()) {
  if (!notification || notification.active === false) return false;
  const startsAt = Date.parse(notification.startsAt);
  const endsAt = Date.parse(notification.endsAt);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return false;
  return startsAt <= now && now < endsAt;
}

/**
 * مطابقة الجمهور. hasOrder = الزائر عنده أوردر حقيقي مؤكد
 * (السلة لا تُحسب شراءً).
 */
export function audienceMatches(notification, hasOrder) {
  const audience = notification?.audience || "all";
  if (audience === "all") return true;
  if (audience === "has_order") return hasOrder === true;
  if (audience === "never_purchased") return hasOrder !== true;
  return false;
}

/**
 * الترتيب: المثبّت الأول (ترتيب تصاعدي)، وبعده الأحدث بدايةً،
 * ثم الأحدث إنشاءً كفاصل أخير حتى لا يبقى الترتيب عشوائيًا.
 */
export function sortNotifications(list = []) {
  return [...list].sort((a, b) => {
    const pinnedDiff = Number(b?.pinned === true) - Number(a?.pinned === true);
    if (pinnedDiff !== 0) return pinnedDiff;
    if (a?.pinned === true && b?.pinned === true) {
      const orderDiff = (Number(a?.order) || 0) - (Number(b?.order) || 0);
      if (orderDiff !== 0) return orderDiff;
    }
    const startsDiff = Date.parse(b?.startsAt) - Date.parse(a?.startsAt);
    if (Number.isFinite(startsDiff) && startsDiff !== 0) return startsDiff;
    const createdDiff = Date.parse(b?.createdAt) - Date.parse(a?.createdAt);
    return Number.isFinite(createdDiff) ? createdDiff : 0;
  });
}

/** الفلترة الكاملة: حيّ + جمهور، ثم ترتيب. */
export function selectNotifications(list = [], { hasOrder = false, now = Date.now() } = {}) {
  return sortNotifications(
    list.filter((n) => isLive(n, now) && audienceMatches(n, hasOrder)),
  );
}

/** الشكل الذي يخرج للواجهة: بدون أي حقل داخلي (createdBy، حقول التتبع…). */
export function toPublicNotification(notification) {
  const n = normalizeNotification(notification);
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    imageUrl: n.imageUrl,
    ctaLabel: n.ctaLabel,
    ctaUrl: n.ctaUrl,
    discountCode: n.discountCode,
    pinned: n.pinned,
    order: n.order,
    startsAt: n.startsAt,
    endsAt: n.endsAt,
    active: true,
    game: n.game,
  };
}

/** الشارة الحمراء = عدد غير المقروء (بحد أقصى 99+ في العرض). */
export function unreadCount(items = [], readIds = []) {
  const read = new Set(Array.isArray(readIds) ? readIds : []);
  return items.filter((item) => !read.has(item.id)).length;
}

export function badgeText(count) {
  const value = Number(count) || 0;
  if (value <= 0) return "";
  return value > 99 ? "99+" : String(value);
}

/** يحذف من قائمة المقروء أي معرّف لم يبقَ في القائمة الحالية. */
export function pruneReadIds(readIds = [], items = []) {
  const live = new Set(items.map((item) => item.id));
  return (Array.isArray(readIds) ? readIds : []).filter((id) => live.has(id));
}

/** يضيف معرّفًا لقائمة المقروء بدون تكرار. */
export function addReadId(readIds = [], id) {
  const list = Array.isArray(readIds) ? readIds : [];
  if (!id || list.includes(id)) return list;
  return [...list, id];
}

/** الإشعارات المخفية محليًا بزر «مسح». */
export function hideCleared(items = [], clearedIds = []) {
  const cleared = new Set(Array.isArray(clearedIds) ? clearedIds : []);
  return items.filter((item) => !cleared.has(item.id));
}

/** تواريخ النموذج: يبدأ الآن، وينتهي بعد 7 أيام افتراضيًا. */
export function defaultSchedule(now = Date.now()) {
  return {
    startsAt: new Date(now).toISOString(),
    endsAt: new Date(now + DEFAULT_DURATION_DAYS * 86400000).toISOString(),
  };
}

/** يقصّ نهاية المدة على أقصى 30 يومًا من البداية. */
export function clampEndToMax(startIso, endIso) {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return endIso;
  const max = start + MAX_DURATION_DAYS * 86400000;
  return end > max ? new Date(max).toISOString() : endIso;
}

/** صياغة عربية مختصرة لوقت الإشعار (قبل ساعتين، أمس، 12 ديسمبر). */
export function formatNotificationTime(iso, now = Date.now()) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const diff = now - time;
  if (diff < 0) return "الآن";
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "الآن";
  if (minutes < 60) return `منذ ${arabicUnit(minutes, "دقيقة", "دقيقتين", "دقائق", "دقيقة")}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `منذ ${arabicUnit(hours, "ساعة", "ساعتين", "ساعات", "ساعة")}`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "أمس";
  if (days < 7) return `منذ ${arabicUnit(days, "يوم", "يومين", "أيام", "يوم")}`;
  const date = new Date(time);
  const months = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  return `${date.getDate()} ${months[date.getMonth()]}`;
}

// صيغة عربية فصحى للعدد مع المعدود: مفرد، مثنى، جمع (٣-١٠)، ثم تمييز مفرد.
function arabicUnit(count, one, two, few, many) {
  if (count === 1) return one;
  if (count === 2) return two;
  if (count <= 10) return `${count} ${few}`;
  return `${count} ${many}`;
}
