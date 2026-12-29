// ============================================
// 🧪 TEST MODE — نافذة طلبات تجريبية على المتجر الحقيقي
// ============================================
//
// المشكلة: مفيش طريقة نجرب فيها الطلب على الدومين الحقيقي من غير ما
// الطلب يتسجل في التقارير (Meta / TikTok / GA) ويتحسب في العدادات.
//
// الحل: مستند واحد على السيرفر (WindTestMode/current) فيه وقت انتهاء
// النافذة + بصمة هوية الطلب (هاتف/إيميل). لو النافذة مفتوحة والطلب
// جاي من نفس الهوية، الطلب بيتعلّم isTest وبيتخطى التتبع والعدادات.
//
// الهويات بتتخزن مشفرة (SHA-256) — المستند عمره ما بيحتوي رقم تليفون
// أو إيميل صريح.
//
// كل الدوال هنا نقية (من غير Firestore) عشان تتختبر لوحدها، والراوتس
// هي اللي بتقرأ وتكتب المستند.

export const TEST_MODE_COLLECTION = "WindTestMode";
export const TEST_MODE_DOC_ID = "current";

// 30 دقيقة: كفاية لتجربة طلب أو اتنين، وقصيرة كفاية لو حد نسي يقفلها.
export const TEST_MODE_WINDOW_MS = 30 * 60 * 1000;

// الهوية الافتراضية اللي بتظهر جاهزة في لوحة الأدمن (صاحب المتجر).
// القيم دي بتتبعت للراوت عند التشغيل وبتتخزن مشفرة — مش بتتحفظ صريحة.
export const DEFAULT_TEST_IDENTITIES = {
  phone: "01055351494",
  email: "windegp@gmail.com",
};

export function normalizeTestPhone(value) {
  return String(value || "").replace(/\D/g, "");
}

// مفتاح مقارنة الرقم: آخر 10 أرقام، عشان 01055351494 و+201055351494
// و00201055351494 كلهم يبقوا نفس الرقم. أقل من 10 أرقام بيقارن زي ما هو.
export function testPhoneKey(value) {
  const digits = normalizeTestPhone(value);
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function normalizeTestEmail(value) {
  return String(value || "").trim().toLowerCase();
}

async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// بصمة الهوية: بادئة النوع بتفصل الهاتف عن الإيميل حتى لو القيمتين
// اتفقوا في النص.
export async function testIdentityHashes({ phone, email } = {}) {
  const digits = testPhoneKey(phone);
  const mail = normalizeTestEmail(email);
  return {
    phoneHash: digits ? await sha256Hex(`phone:${digits}`) : "",
    emailHash: mail ? await sha256Hex(`email:${mail}`) : "",
  };
}

export function testModeIsActive(state, now = Date.now()) {
  const until = Number(state?.enabledUntil);
  return Number.isFinite(until) && until > now;
}

export function testModeRemainingMs(state, now = Date.now()) {
  const until = Number(state?.enabledUntil);
  if (!Number.isFinite(until)) return 0;
  return Math.max(0, until - now);
}

// المستند اللي بيتكتب عند فتح النافذة. enabledUntil رقم (epoch ms) لأن
// كاتب Firestore على السيرفر بيدعم نص/رقم/بوليان بس.
export async function buildTestModeState({ phone, email, armedBy = "", now = Date.now() } = {}) {
  // الهوية الافتراضية بتكمّل الناقص: النافذة بتتفتح عادة برقم صاحب المتجر،
  // ولو الإيميل ما اتبعتش معاه تبقى البصمة على الرقم وحده — وأي غلطة رقم
  // واحدة (زي 01055351495 بدل 01055351494) بتخلي الطلب يعدّي كطلب حقيقي.
  // بنكمّل الإيميل (والميل) من الافتراضي بدل ما نوسّع المطابقة نفسها:
  // البصمات تفضل SHA-256 مطابقة بالحرف، مفيش أي تسامح جديد.
  const filledPhone = normalizeTestPhone(phone) || DEFAULT_TEST_IDENTITIES.phone;
  const filledEmail = normalizeTestEmail(email) || DEFAULT_TEST_IDENTITIES.email;
  const { phoneHash, emailHash } = await testIdentityHashes({ phone: filledPhone, email: filledEmail });
  return {
    enabledUntil: now + TEST_MODE_WINDOW_MS,
    phoneHash,
    emailHash,
    armedBy: String(armedBy || ""),
    updatedAt: now,
  };
}

export async function isTestIdentity(state, { phone, email } = {}) {
  const { phoneHash, emailHash } = await testIdentityHashes({ phone, email });
  if (phoneHash && state?.phoneHash && phoneHash === state.phoneHash) return true;
  if (emailHash && state?.emailHash && emailHash === state.emailHash) return true;
  return false;
}

// القرار النهائي: نافذة مفتوحة + هوية مطابقة. أي خطأ أو مستند ناقص = false
// (الطلب يبقى طلب عادي بتتبعه العادي).
export async function evaluateTestOrder(state, identity, now = Date.now()) {
  if (!testModeIsActive(state, now)) return false;
  return isTestIdentity(state, identity);
}

/**
 * هل الطلب ده تجربة؟ بيقرا `WindTestMode/current` بنفس الستور اللي الطلب
 * بيتحفظ بيه، وبيقارن بصمة الهوية اللي الشيك أوت بيبعتها (نفس تطبيع
 * `testPhoneKey` / `normalizeTestEmail`).
 *
 * أي فشل (مستند ناقص، نافذة مقفولة، هوية مختلفة، خطأ قراءة) = **طلب حقيقي**،
 * زي ما كان بالظبط قبل التغيير. الاختيار الوحيد اللي بيقلب النتيجة هو
 * `isManualTestOrder` اللي الأدمن بيبعته.
 */
export async function testOrderForIdentity({ phone, email, store, now = Date.now() } = {}) {
  if (!store?.get) return false;
  try {
    const doc = await store.get(TEST_MODE_COLLECTION, TEST_MODE_DOC_ID);
    const state = doc?.data || null;
    return await evaluateTestOrder(state, { phone, email }, now);
  } catch (error) {
    console.error(JSON.stringify({ event: "test_mode", code: "READ_FAILED", detail: error?.code || "UNEXPECTED" }));
    return false;
  }
}
