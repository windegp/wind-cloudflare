// جلسة لعب من السيرفر: نتيجة اللعبة لا تُقبل من POST مباشر.
// النافذة تطلب جلسة قبل اللعب، والسيرفر يتحقق عند الاشتراك أن الجلسة
// موجودة وغير مستخدمة وأن مدة لعب معقولة مرت، ثم يستهلكها مرة واحدة.
// النسبة نفسها محسوبة على السيرفر من إعدادات الأدمن ومقفولة بسقف نسبة
// المشتركين الحالية (percentForScore)، فلا يمكن تجاوزها بأي نتيجة.

export const GAME_SESSION_MIN_AGE_MS = 2500; // 3 تصويبات تستغرق ثواني فعلاً
export const GAME_SESSION_MAX_AGE_MS = 15 * 60 * 1000;
export const GAME_SESSION_COLLECTION = "SubscriberGameSessions";
// أقصر مدة بين تصويبتين على السيرفر: طيران الكرة وإعادة ضبطها يستغرق
// أكثر من ثانية، فطلب ثلاث تصويبات في نفس اللحظة مرفوض.
export const GAME_SHOT_MIN_INTERVAL_MS = 700;

/**
 * تحقق من جلسة محفوظة: موجودة، غير مستخدمة، وعمرها ضمن الحدود.
 * minAgeMs = 0 لتسجيل التصويبات (العميل قد يسحب الكرة في أول ثانية)،
 * والحد الأدنى الافتراضي يُطبَّق عند استهلاك الجلسة في الاشتراك.
 */
export function validateGameSession(session, now = Date.now(), { minAgeMs = GAME_SESSION_MIN_AGE_MS } = {}) {
  if (!session || typeof session !== "object") return { ok: false, error: "missing" };
  if (session.usedAt) return { ok: false, error: "used" };
  const issuedAt = Number(session.issuedAt);
  if (!Number.isFinite(issuedAt)) return { ok: false, error: "invalid" };
  const age = now - issuedAt;
  if (age < minAgeMs) return { ok: false, error: "too_fast" };
  if (age > GAME_SESSION_MAX_AGE_MS) return { ok: false, error: "expired" };
  return { ok: true };
}

/**
 * النتيجة المسجلة على السيرفر لهذه الجلسة (0-3). هذه هي النتيجة الوحيدة
 * التي تُحفظ للمشترك — أي رقم يرسله المتصفح لا يُقرأ.
 */
export function sessionScore(session) {
  const raw = Number(session?.score);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(3, Math.floor(raw)));
}

/** عدد التصويبات المسجلة على السيرفر لهذه الجلسة. */
export function sessionShots(session) {
  const raw = Number(session?.shots);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.floor(raw));
}

/** تحويل قيمة Firestore REST (بما فيها الخرائط المتداخلة) إلى قيمة عادية. */
export function parseFirestoreValue(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.stringValue === "string") return value.stringValue;
  if (typeof value.booleanValue === "boolean") return value.booleanValue;
  if (typeof value.integerValue === "string") return Number(value.integerValue);
  if (typeof value.doubleValue === "number") return value.doubleValue;
  if (value.nullValue !== undefined) return null;
  if (value.mapValue?.fields) {
    const out = {};
    for (const [k, v] of Object.entries(value.mapValue.fields)) out[k] = parseFirestoreValue(v);
    return out;
  }
  if (Array.isArray(value.arrayValue?.values)) {
    return value.arrayValue.values.map(parseFirestoreValue);
  }
  return null;
}

export function parseFirestoreDocDeep(restDoc) {
  if (!restDoc?.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(restDoc.fields)) out[k] = parseFirestoreValue(v);
  return out;
}
