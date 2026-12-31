export function normalizePhoneForMetaHash(phone) {
  if (!phone) return undefined;
  const value = String(phone).trim();
  if (!value) return undefined;

  const digits = value.replace(/[^0-9]/g, "");
  if (!digits) return undefined;

  if (/^01[0125][0-9]{8}$/.test(digits)) {
    return `2${digits}`;
  }

  if (/^201[0125][0-9]{8}$/.test(digits)) {
    return digits;
  }

  return digits;
}

// تطبيع المدينة والمحافظة لـMeta فقط — لا يلمس القيمة المخزنة ولا المعروضة.
//
// حسب وثيقة Meta لمعاملات بيانات العميل:
//   ct: "Lowercase only with no punctuation, no special characters, and no
//   spaces." — أمثلتها: paris / london / newyork
//   st: نفس القاعدة لغير الولايات المتحدة، ورمز ANSI من حرفين للولايات.
//
// الوثيقة ساكتة عن العربية تحديدًا، وبتقول إن الحروف الخاصة تُرسل UTF-8 زي
// ما هي (مثال fn عندها: Valéry ← valéry، الحرف المشكول فاضل زي ما هو).
// فالقاعدة المختارة هي أقرب قراءة حرفية للوثيقة:
//   • تشكيل عربي وتطويل (حركات اختيارية ماحدش بيكتبها في بيانات حسابه)
//     يتشالوا — زي ما "no special characters" بتقصد.
//   • الهمزة والألف بأشكالها والتاء المربوطة بتفضل زي ما هي. ما بنحوّلش
//     أ/إ/آ ← ا ولا ة ← ه: Meta نفسها ما بتطويش الحروف (é فاضلة é في
//     مثالها)، فلو طويناها هنبعت hash لقيمة Meta عمرها ما بتحسبها.
//   • كل ترقيم ورموز ومسافات تتشال، والحروف اللاتينية تتطبع لحروف صغيرة.
const ARABIC_TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

export function normalizePlaceForMetaHash(value) {
  if (value === undefined || value === null) return undefined;
  let text = String(value).normalize("NFKC").replace(ARABIC_TASHKEEL, "").toLowerCase();
  text = text.replace(/\s+/g, "").replace(/[\p{P}\p{S}]/gu, "");
  return text || undefined;
}

// الرمز البريدي: "lowercase with no spaces and no dash". بنبعته بس لما يبقى
// شكل معقول (3–10 حروف/أرقام وفي رقم واحد على الأقل)؛ غير كده الحقل يتشال
// بدل ما نبعت hash لقيمة فاضية أو نص مش رمز بريدي أصلًا.
const POSTAL_MIN = 3;
const POSTAL_MAX = 10;

export function normalizePostalCodeForMetaHash(value) {
  if (value === undefined || value === null) return undefined;
  const text = String(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  if (text.length < POSTAL_MIN || text.length > POSTAL_MAX) return undefined;
  if (!/\d/.test(text)) return undefined;
  return text;
}

function addIfPresent(target, key, value) {
  if (value === undefined || value === null) return;
  const normalized = String(value).trim();
  if (!normalized) return;
  target[key] = normalized;
}

export function buildCheckoutMetaUserData(formData = {}, fallback = {}) {
  const data = {};

  addIfPresent(data, "email", formData.email || fallback.email);
  addIfPresent(data, "phone", formData.phone || fallback.phone);
  addIfPresent(data, "first_name", formData.firstName);
  addIfPresent(data, "last_name", formData.lastName);
  addIfPresent(data, "city", formData.city);
  addIfPresent(data, "state", formData.governorate);
  addIfPresent(data, "country", fallback.country || "EG");
  addIfPresent(data, "zip", formData.postalCode);

  return data;
}
