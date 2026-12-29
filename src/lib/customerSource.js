// ============================================
// 🧭 مصدر العميل — من أين جاء أول مرة
// ============================================
//
// قيمة واحدة ثابتة على مستند `Customers` باسم `signup_source`، تُكتب عند
// أول إنشاء للمستند (أو تُملأ إن غابت) ولا تُكتب فوقها أبدًا، حتى يبقى
// المصدر الأول هو المعتمد للفلترة في الأدمن.
//
// القيم قائمة بيضاء: أي قيمة خارجها تُرفض ويرجع الافتراضي الخاص بالمسار،
// فلا يستطيع العميل حقن نص حر في بطاقته أو في إيميل الإشعار.

export const CUSTOMER_SOURCES = Object.freeze({
  account_page: "صفحة الحساب",
  subscriber_game: "لعبة المشتركين",
  footer_banner: "بانر أسفل الموقع",
  checkout_order: "طلب شراء",
  google: "تسجيل الدخول بحساب Google",
  phone_otp: "رمز الهاتف",
  password_signup: "إنشاء حساب بكلمة مرور",
  email_code: "رمز البريد الإلكتروني",
});

// أسماء قديمة/مختصرة كانت تُستخدم في مسارات الاشتراك.
const ALIASES = Object.freeze({
  game: "subscriber_game",
  popup: "subscriber_game",
  footer: "footer_banner",
  portal: "footer_banner",
  portal_banner: "footer_banner",
  banner: "footer_banner",
  checkout: "checkout_order",
  order: "checkout_order",
  account: "account_page",
  otp: "phone_otp",
  password: "password_signup",
});

/** يطبّع قيمة مصدر واردة من العميل إلى قيمة معتمدة، أو الافتراضي. */
export function normalizeCustomerSource(value, fallback = "account_page") {
  const raw = String(value ?? "").trim().toLowerCase();
  if (Object.hasOwn(CUSTOMER_SOURCES, raw)) return raw;
  if (Object.hasOwn(ALIASES, raw)) return ALIASES[raw];
  const fb = String(fallback ?? "").trim().toLowerCase();
  if (Object.hasOwn(CUSTOMER_SOURCES, fb)) return fb;
  if (Object.hasOwn(ALIASES, fb)) return ALIASES[fb];
  return "account_page";
}

export function customerSourceLabel(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (Object.hasOwn(CUSTOMER_SOURCES, raw)) return CUSTOMER_SOURCES[raw];
  if (Object.hasOwn(ALIASES, raw)) return CUSTOMER_SOURCES[ALIASES[raw]];
  return "غير معروف";
}

/**
 * المصدر الفعّال لعرضه في الأدمن: `signup_source` أولًا، ثم مصدر الاشتراك
 * القديم (`subscriber_source`: game/footer) للعملاء القدامى.
 */
export function effectiveCustomerSource(customer) {
  const direct = String(customer?.signup_source || "").trim().toLowerCase();
  if (Object.hasOwn(CUSTOMER_SOURCES, direct)) return direct;
  const legacy = String(customer?.subscriber_source || "").trim().toLowerCase();
  if (Object.hasOwn(ALIASES, legacy)) return ALIASES[legacy];
  if (Object.hasOwn(CUSTOMER_SOURCES, legacy)) return legacy;
  return "";
}

/** نص المصدر للعرض: شارة لو معروف، و«غير معروف» نصًّا لو المستند قديم بلا مصدر. */
export const UNKNOWN_CUSTOMER_SOURCE_LABEL = "غير معروف";

export function customerSourceDisplay(customer) {
  const source = effectiveCustomerSource(customer);
  return source
    ? { known: true, source, label: customerSourceLabel(source) }
    : { known: false, source: "", label: UNKNOWN_CUSTOMER_SOURCE_LABEL };
}

/**
 * مصدر المشترك الجديد في مسار الاشتراك.
 * المستند الموجود **ما بيتكتبش عليه مصدر** لو كان بلا مصدر: بياناته ما سجلتش
 * أول مرة جاء منين، واختراع مصدر له أسوأ من تركه «غير معروف». المستند
 * الجديد بس هو اللي بياخد مصدره من المسار اللي أنشأه.
 */
export function subscriberSignupSource({ isNew = false, isGame = false } = {}) {
  if (!isNew) return "";
  return isGame ? "subscriber_game" : "footer_banner";
}

export const CUSTOMER_SOURCE_OPTIONS = Object.freeze(
  Object.entries(CUSTOMER_SOURCES).map(([value, label]) => ({ value, label })),
);
