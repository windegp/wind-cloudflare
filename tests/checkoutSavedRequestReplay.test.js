// بعد إغلاق بوابة الكارت يجب أن يُرسل اختيار العميل الحالي، لا طلب الكارت المحفوظ.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { shouldReplaySavedRequest } from "@/lib/checkoutAttemptBrowser";

const pageSource = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");

describe("إعادة إرسال الطلب المحفوظ", () => {
  it("محاولة كارت غير مؤكدة لا تُعاد", () => {
    expect(shouldReplaySavedRequest({ paymentMethod: "card" })).toBe(false);
  });

  it("COD وInstaPay والمؤكد يُعادون كما هم", () => {
    expect(shouldReplaySavedRequest({ paymentMethod: "cod" })).toBe(true);
    expect(shouldReplaySavedRequest({ paymentMethod: "instapay" })).toBe(true);
    expect(shouldReplaySavedRequest({ paymentMethod: "card", confirmedByServer: true })).toBe(true);
  });

  it("الشيك آوت يستخدم القاعدة قبل إعادة الإرسال", () => {
    expect(pageSource).toContain("if (shouldReplaySavedRequest(original)) {");
  });
});
