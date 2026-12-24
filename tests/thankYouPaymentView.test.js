// حالة صندوق التأكيد في صفحة الشكر: ترتيب السلطة (السيرفر ← الرجوع الموقَّع ←
// الإيصال المحلي) وأن إيصال بطاقة بلا حالة لا يُعدّ تأكيدًا.
import { describe, expect, it } from "vitest";
import {
  PAYMENT_VIEW,
  resolveThankYouPaymentView,
  thankYouBoxCopy,
  thankYouHeading,
  isCelebratoryPaymentView,
} from "@/lib/checkoutThankYouState";

const CONFIRMATION_SENTENCE = "هتوصلك رسالة تأكيد على بريدك الإلكتروني قريباً.";

describe("resolveThankYouPaymentView", () => {
  it("إيصال بطاقة بلا حالة ورجوع FAILURE = فشل (الحالة التي وقعت فعلاً)", () => {
    expect(resolveThankYouPaymentView({ status: undefined, paymentMethod: "card", signedFailure: true }))
      .toBe(PAYMENT_VIEW.FAILED);
  });

  it("إيصال بطاقة بلا حالة بلا رجوع فشل = بانتظار، لا تأكيد", () => {
    expect(resolveThankYouPaymentView({ status: undefined, paymentMethod: "card" }))
      .toBe(PAYMENT_VIEW.AWAITING);
  });

  it("pending_payment = بانتظار", () => {
    expect(resolveThankYouPaymentView({ status: "pending_payment", paymentMethod: "card" }))
      .toBe(PAYMENT_VIEW.AWAITING);
  });

  it("paid = مؤكَّد", () => {
    expect(resolveThankYouPaymentView({ status: "paid", paymentMethod: "card" }))
      .toBe(PAYMENT_VIEW.CONFIRMED);
  });

  it("رد السيرفر المدفوع يتقدّم على رجوع يقول FAILURE", () => {
    expect(resolveThankYouPaymentView({ status: "pending_payment", paymentMethod: "card", signedFailure: true, serverPaid: true }))
      .toBe(PAYMENT_VIEW.CONFIRMED);
  });

  it("كاش/إنستاباي المؤكَّد وقت الإرسال = مؤكَّد", () => {
    expect(resolveThankYouPaymentView({ status: "confirmed", paymentMethod: "cod" }))
      .toBe(PAYMENT_VIEW.CONFIRMED);
  });

  it("حالة failed/declined = فشل", () => {
    expect(resolveThankYouPaymentView({ status: "failed", paymentMethod: "card" })).toBe(PAYMENT_VIEW.FAILED);
    expect(resolveThankYouPaymentView({ status: "declined", paymentMethod: "card" })).toBe(PAYMENT_VIEW.FAILED);
  });
});

describe("نصوص الصندوق", () => {
  it("الحالة الفاشلة لا تحمل جملة التأكيد ولا عنوانه", () => {
    const copy = thankYouBoxCopy(PAYMENT_VIEW.FAILED);
    expect(copy.heading).toBe("لم تكتمل عملية الدفع");
    expect(copy.body).not.toContain("تم تأكيد");
    expect(copy.body).not.toBe(CONFIRMATION_SENTENCE);
    expect(`${copy.heading} ${copy.body}`).not.toContain("هتوصلك رسالة تأكيد");
  });

  it("الحالة المؤكَّدة تُبقي النص الحالي كما هو", () => {
    expect(thankYouBoxCopy(PAYMENT_VIEW.CONFIRMED)).toEqual({
      heading: "تم تأكيد طلبك",
      body: CONFIRMATION_SENTENCE,
    });
  });

  it("الحالة المنتظرة: نص فصيح لا يوعد بتأكيد ولا يجزم بعدم الخصم", () => {
    expect(thankYouBoxCopy(PAYMENT_VIEW.AWAITING)).toEqual({
      heading: "لم يتأكد طلبك بعد",
      body: "سنؤكده بمجرد اكتمال التحقق. إذا خُصم منك مبلغ، فلا تكرر الدفع وتواصل معنا.",
    });
  });

  it("عنوان الصفحة لا يقول «شكراً» على دفع فاشل", () => {
    expect(thankYouHeading(PAYMENT_VIEW.FAILED, "إسلام")).toBe("لم تكتمل عملية الدفع");
    expect(thankYouHeading(PAYMENT_VIEW.CONFIRMED, "إسلام")).toBe("شكراً يا إسلام!");
    // طلب لم يؤكّده السيرفر لا يُشكَر صاحبه: عنوان محايد.
    expect(thankYouHeading(PAYMENT_VIEW.AWAITING, "إسلام")).toBe("جارٍ التحقق من طلبك");
    expect(thankYouHeading(PAYMENT_VIEW.AWAITING, "")).not.toContain("شكراً");
    expect(isCelebratoryPaymentView(PAYMENT_VIEW.AWAITING)).toBe(false);
    expect(isCelebratoryPaymentView(PAYMENT_VIEW.FAILED)).toBe(false);
    expect(isCelebratoryPaymentView(PAYMENT_VIEW.CONFIRMED)).toBe(true);
  });
});
