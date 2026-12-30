// تاريخ الميلاد والجنس في تتبع Meta: مسجّل فقط، بعد إثبات السن، وبلا أي قيمة
// مخترعة. أي حالة ناقصة أو غير صالحة = مفيش حقلين خالص.
import { describe, expect, it } from "vitest";
import { ADULT_AGE, ageOn, cairoToday, metaAgeGenderFields, metaGenderValue, parseBirthdate } from "@/lib/metaAgeGender";

const NOW = new Date("2026-12-30T12:00:00Z");

describe("parseBirthdate", () => {
  it("بيقرا YYYY-MM-DD صالح", () => {
    expect(parseBirthdate("1989-09-09")).toMatchObject({ year: 1989, month: 9, day: 9 });
  });

  it("تاريخ غير صالح = null، بلا تصحيح", () => {
    expect(parseBirthdate("1989-02-30")).toBe(null);
    expect(parseBirthdate("1989-13-01")).toBe(null);
    expect(parseBirthdate("09/09/1989")).toBe(null);
    expect(parseBirthdate("")).toBe(null);
    expect(parseBirthdate(null)).toBe(null);
  });
});

describe("ageOn", () => {
  it("بيحسب السن قبل وبعد عيد الميلاد", () => {
    expect(ageOn("1989-09-09", NOW)).toBe(37);
    expect(ageOn("1989-12-31", NOW)).toBe(36);
  });

  it("تاريخ في المستقبل = null", () => {
    expect(ageOn("2030-01-01", NOW)).toBe(null);
  });
});

describe("metaGenderValue", () => {
  it("male/female فقط، وأي حاجة تانية فراغ", () => {
    expect(metaGenderValue("male")).toBe("m");
    expect(metaGenderValue("female")).toBe("f");
    expect(metaGenderValue("")).toBe("");
    expect(metaGenderValue("ذكر")).toBe("");
    expect(metaGenderValue("other")).toBe("");
  });
});

describe("metaAgeGenderFields", () => {
  it("تاريخ وجنس صالحين وفوق ١٨: db بصيغة YYYYMMDD وge", () => {
    expect(metaAgeGenderFields({ birthdate: "1989-09-09", gender: "male", now: NOW }))
      .toEqual({ db: "19890909", ge: "m" });
  });

  it("تاريخ ناقص: مفيش حقلين خالص (العمر غير مُثبت)", () => {
    expect(metaAgeGenderFields({ birthdate: "", gender: "male", now: NOW })).toEqual({});
    expect(metaAgeGenderFields({ gender: "male", now: NOW })).toEqual({});
  });

  it("تاريخ غير صالح: مفيش حقلين، ومش بنصلّحه", () => {
    expect(metaAgeGenderFields({ birthdate: "1989-02-30", gender: "female", now: NOW })).toEqual({});
  });

  it("أقل من ١٨: مفيش حقلين، ولا ge لوحده", () => {
    const justUnder = "2009-06-01";
    expect(ageOn(justUnder, NOW)).toBe(17);
    expect(metaAgeGenderFields({ birthdate: justUnder, gender: "female", now: NOW })).toEqual({});
    expect(ADULT_AGE).toBe(18);
  });

  it("يوم عيد الميلاد الـ١٨: بيتبعت", () => {
    expect(metaAgeGenderFields({ birthdate: "2008-12-30", gender: "male", now: NOW })).toEqual({ db: "20081230", ge: "m" });
  });

  it("جنس غير صالح: db بس، والجنس بيتشال", () => {
    expect(metaAgeGenderFields({ birthdate: "1989-09-09", gender: "other", now: NOW })).toEqual({ db: "19890909" });
  });

  it("جنس لوحده (بلا تاريخ): ما بيتبعتش أبدًا", () => {
    expect(metaAgeGenderFields({ gender: "female", now: NOW })).toEqual({});
  });
});

describe("السن بتقويم القاهرة", () => {
  // ٢٣:٣٠ UTC يوم ٢٩ ديسمبر = ٠١:٣٠ يوم ٣٠ ديسمبر في القاهرة.
  const LATE_UTC = new Date("2026-12-29T23:30:00Z");

  it("cairoToday بيرجّع تاريخ القاهرة مش UTC", () => {
    expect(cairoToday(LATE_UTC)).toEqual({ year: 2026, month: 12, day: 30 });
  });

  it("يوم عيد الميلاد الـ١٨ نفسه: db بيتبعت (والجنس معاه)", () => {
    expect(ageOn("2008-12-30", LATE_UTC)).toBe(18);
    expect(metaAgeGenderFields({ birthdate: "2008-12-30", gender: "female", now: LATE_UTC }))
      .toEqual({ db: "20081230", ge: "f" });
  });

  it("اليوم اللي قبله: مفيش db ولا ge", () => {
    expect(ageOn("2008-12-31", LATE_UTC)).toBe(17);
    expect(metaAgeGenderFields({ birthdate: "2008-12-31", gender: "female", now: LATE_UTC })).toEqual({});
  });

  it("تاريخ في المستقبل: مفيش حقلين", () => {
    expect(ageOn("2030-01-01", LATE_UTC)).toBe(null);
    expect(metaAgeGenderFields({ birthdate: "2030-01-01", gender: "male", now: LATE_UTC })).toEqual({});
  });

  it("٢٩ فبراير: ما بيكسرش وما بيزيحش السن سنة", () => {
    const leap = "2008-02-29";
    expect(ageOn(leap, new Date("2026-02-28T10:00:00Z"))).toBe(17);
    expect(ageOn(leap, new Date("2026-03-01T10:00:00Z"))).toBe(18);
    expect(metaAgeGenderFields({ birthdate: leap, gender: "male", now: new Date("2026-02-28T10:00:00Z") })).toEqual({});
    expect(metaAgeGenderFields({ birthdate: leap, gender: "male", now: new Date("2026-03-01T10:00:00Z") }))
      .toEqual({ db: "20080229", ge: "m" });
  });

  it("١٨+ بلا جنس: db بس", () => {
    expect(metaAgeGenderFields({ birthdate: "1989-09-09", now: LATE_UTC })).toEqual({ db: "19890909" });
  });
});
