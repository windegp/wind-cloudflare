import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readFailedPaymentReturn, CHECKOUT_PROMO_KEY } from "@/lib/failedPaymentReturn";

const storage = (entries) => ({ getItem: (key) => entries[key] ?? null });
const saved = JSON.stringify({ orderId: "WIND-D-1", quoteToken: "t", formData: { firstName: "منى", phone: "01000000000" } });
const URL_FAILED = "?payment=failed&merchantOrderId=WIND-D-1";

describe("الرجوع من دفع فاشل", () => {
  it("يعيد بيانات العميل وكود الخصم", () => {
    const back = readFailedPaymentReturn(URL_FAILED, storage({ wind_durable_request_v1: saved, [CHECKOUT_PROMO_KEY]: "SAVE10" }));
    expect(back).toMatchObject({ orderId: "WIND-D-1", quoteToken: "t", promoCode: "SAVE10", formData: { firstName: "منى" } });
  });

  it("لا يستخدم بيانات محاولة برقم مختلف", () => {
    const back = readFailedPaymentReturn("?payment=failed&merchantOrderId=WIND-D-2", storage({ wind_durable_request_v1: saved }));
    expect(back.formData).toBeNull();
  });

  it("الزيارة العادية للشيك آوت لا تتأثر", () => {
    expect(readFailedPaymentReturn("", storage({ wind_durable_request_v1: saved }))).toBeNull();
  });

  it("الشيك آوت يستخدمها ويعرض الرسالة", () => {
    const page = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");
    expect(page).toContain("readFailedPaymentReturn(window.location.search, window.sessionStorage)");
    expect(page).toContain("{FAILED_PAYMENT_TEXT}");
  });
});
