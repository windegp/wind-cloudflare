// الدفع الفاشل لا يصل لصفحة الشكر: التحويل في middleware قبل رسم أي صفحة.
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware, config } from "@/middleware";

const visit = (query) => middleware(new NextRequest(`https://windeg.com/thank-you?${query}`));

describe("تحويل الدفع الفاشل", () => {
  it("FAILURE يرجّع العميل للشيك آوت", () => {
    const res = visit("paymentStatus=FAILURE&merchantOrderId=WIND-D-x");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")).pathname).toBe("/checkout");
    expect(new URL(res.headers.get("location")).search).toBe("?payment=failed&merchantOrderId=WIND-D-x");
    expect(config.matcher).toContain("/thank-you");
  });

  it("الدفع الناجح والدفع عند الاستلام يكمّلان لصفحة الشكر", () => {
    for (const query of ["paymentStatus=SUCCESS&orderId=WIND-D-x", "orderId=WIND-D-x"]) {
      expect(visit(query).headers.get("location")).toBeNull();
    }
  });
});
