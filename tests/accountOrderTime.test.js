// توقيت الطلبات: «YYYY-MM-DD HH:MM:SS» بتوقيت القاهرة يُقرأ كتوقيت القاهرة،
// لا كتوقيت التنفيذ (UTC على Workers). صيفًا +٣ وشتاءً +٢.
import { describe, expect, it } from "vitest";
import { cairoOffsetMs, parseCairoWallClock, parseOrderTime } from "@/lib/accountOrders";

describe("parseOrderTime: توقيت القاهرة الصريح", () => {
  it("تاريخ شتوي: 18:30 القاهرة = 16:30Z", () => {
    expect(parseOrderTime("2026-12-22 18:30:00")).toBe(Date.parse("2026-12-22T16:30:00Z"));
  });

  it("تاريخ صيفي: 12:00 القاهرة = 09:00Z", () => {
    expect(parseOrderTime("2026-07-15 12:00:00")).toBe(Date.parse("2026-07-15T09:00:00Z"));
  });

  it("بلا ثوانٍ يُقرأ أيضًا كتوقيت القاهرة", () => {
    expect(parseOrderTime("2026-12-22 18:30")).toBe(Date.parse("2026-12-22T16:30:00Z"));
  });

  it("بفاصل T وبلا منطقة = توقيت القاهرة كذلك", () => {
    expect(parseOrderTime("2026-12-22T18:30:00")).toBe(Date.parse("2026-12-22T16:30:00Z"));
  });

  it("قيمة بتوقيت صريح تبقى كما هي: ISO بـZ", () => {
    expect(parseOrderTime("2026-12-23T07:55:40.000Z")).toBe(Date.parse("2026-12-23T07:55:40.000Z"));
  });

  it("قيمة بإزاحة صريحة تبقى كما هي", () => {
    expect(parseOrderTime("2026-12-23T09:55:40+02:00")).toBe(Date.parse("2026-12-23T07:55:40.000Z"));
  });

  it("فارغ أو غير صالح يرجع null", () => {
    expect(parseOrderTime("")).toBeNull();
    expect(parseOrderTime(null)).toBeNull();
    expect(parseOrderTime("not a date")).toBeNull();
  });
});

describe("cairoOffsetMs", () => {
  it("+٣ ساعات في الصيف", () => {
    expect(cairoOffsetMs(Date.parse("2026-07-15T09:00:00Z"))).toBe(3 * 60 * 60 * 1000);
  });

  it("+٢ ساعتان في الشتاء", () => {
    expect(cairoOffsetMs(Date.parse("2026-12-22T16:30:00Z"))).toBe(2 * 60 * 60 * 1000);
  });
});

describe("parseCairoWallClock: ذهاب وعودة", () => {
  it.each([
    ["2026-01-05 00:00:00", "2026-01-04T22:00:00Z"],
    ["2026-03-01 06:15:30", "2026-03-01T04:15:30Z"],
    ["2026-08-09 23:59:59", "2026-08-09T20:59:59Z"],
    ["2026-11-30 12:00:00", "2026-11-30T10:00:00Z"],
  ])("%s = %s", (wall, instant) => {
    expect(parseCairoWallClock(wall)).toBe(Date.parse(instant));
  });
});
