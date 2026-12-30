// ============================================
// 🎂 تاريخ الميلاد والجنس لتتبع Meta (CAPI)
// ============================================
//
// Meta بتقبل حقلين في `user_data`: `db` (تاريخ الميلاد بصيغة YYYYMMDD) و`ge`
// (الجنس: m أو f)، والاتنين لازم يتجزّؤا SHA-256 قبل الإرسال.
//
// قواعد الإرسال (قرار المالك، مقصودة إنها شرط واحد واضح عشان تتقلب بسطر):
//   • مسجّل فقط، والقيم من ملفه هو. الزائر ما عندهوش ملف، فمافيش حقلين.
//   • مفيش تاريخ ميلاد أو التاريخ غير صالح ⇒ **مفيش حقلين خالص**، مش db بس:
//     العمر مش مُثبت، ومفيش داعي نبعت نصف معلومة.
//   • أقل من ١٨ سنة ⇒ مفيش حقلين.
//   • الجنس لوحده ما بيتبعتش أبدًا (بيتبعت مع db بعد إثبات السن فقط).
//   • قيمة غير صالحة بتتشال، وما بتتحوّلش لحاجة «معقولة» بالتخمين.

export const ADULT_AGE = 18;

// السن بيتحسب بتقويم القاهرة، مش UTC ومش توقيت السيرفر: العميل في مصر، و«اليوم»
// اللي بيقرأ فيه عيد ميلاده هو يومه هو. Intl.DateTimeFormat بتوقيت Africa/Cairo
// بيرجّع تاريخ اليوم الميلادي في القاهرة بغض النظر عن توقيت العملية.
const CAIRO_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
});

/** { year, month, day } لتاريخ اليوم في القاهرة، أو null لو التوقيت غير صالح. */
export function cairoToday(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = CAIRO_DATE.formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  const year = get("year");
  const month = get("month");
  const day = get("day");
  if (!year || !month || !day) return null;
  return { year, month, day };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** تاريخ صالح (YYYY-MM-DD) أو null. ما بيصحّحش ولا بيخمّن. */
export function parseBirthdate(value) {
  const match = ISO_DATE.exec(String(value ?? "").trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day, ms: date.getTime() };
}

/** السن بالسنوات في تاريخ `now`، أو null لو التاريخ غير صالح أو في المستقبل. */
export function ageOn(birthdate, now = new Date()) {
  const birth = parseBirthdate(birthdate);
  if (!birth) return null;
  const today = cairoToday(now);
  if (!today) return null;
  // مقارنة تواريخ ميلادية في القاهرة: يوم عيد الميلاد نفسه السن بيزيد.
  // ٢٩ فبراير في سنة غير كبيسة: مفيش (٢،٢٩) في التقويم، فالزيادة بتحصل
  // أول مارس — سلوك ثابت، ومفيش أي رمي أو انزياح سنة.
  const birthDay = Date.UTC(birth.year, birth.month - 1, birth.day);
  const todayDay = Date.UTC(today.year, today.month - 1, today.day);
  if (birthDay > todayDay) return null;
  let age = today.year - birth.year;
  const hadBirthday = today.month > birth.month || (today.month === birth.month && today.day >= birth.day);
  if (!hadBirthday) age -= 1;
  return age;
}

/** m / f، أو "" لأي قيمة تانية (مش بنستنتج الجنس). */
export function metaGenderValue(gender) {
  const value = String(gender ?? "").trim().toLowerCase();
  if (value === "male" || value === "m") return "m";
  if (value === "female" || value === "f") return "f";
  return "";
}

/**
 * الحقول الجاهزة للتجزئة: { db, ge } أو {} — والشرط كله في سطر واحد هنا.
 * `age` غير مُثبت ⇒ {} (سواء تاريخ ناقص أو غير صالح أو أقل من ١٨).
 */
export function metaAgeGenderFields({ birthdate, gender, now = new Date() } = {}) {
  const age = ageOn(birthdate, now);
  if (age === null || age < ADULT_AGE) return {};
  const birth = parseBirthdate(birthdate);
  const fields = { db: `${birth.year}${String(birth.month).padStart(2, "0")}${String(birth.day).padStart(2, "0")}` };
  const ge = metaGenderValue(gender);
  if (ge) fields.ge = ge;
  return fields;
}
