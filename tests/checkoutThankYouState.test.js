import { describe, expect, it } from "vitest";
import { resolveThankYouState, rendersReceiptBeforeVerification, initialThankYouVerification } from "@/lib/checkoutThankYouState";
const legacy = "WIND-92581-R7";
const durable = "WIND-D-12345678-1234-4123-8123-123456789012";
it("legacy COD/InstaPay redirect with removed pendingOrder never enters durable warning", () => {
  expect(resolveThankYouState(legacy, [])).toEqual({ durable: false, receipt: null });
});
it("stale durable data in the same browser cannot hijack a legacy confirmation", () => {
  expect(resolveThankYouState(legacy, [JSON.stringify({ orderId: durable, durable: true })])).toEqual({ durable: false, receipt: null });
});
it("selects matching receipt rather than first stored record", () => {
  expect(resolveThankYouState(legacy, [JSON.stringify({ orderId: durable, durable: true }), JSON.stringify({ orderId: legacy })])).toEqual({ durable: false, receipt: { orderId: legacy } });
});
it("legacy malformed or missing storage does not show payment-pending page", () => {
  expect(resolveThankYouState(legacy, ["broken-json", null]).durable).toBe(false);
});
it("durable order with no receipt still requires verification even when creation gate is off", () => {
  expect(resolveThankYouState(durable, [])).toEqual({ durable: true, receipt: null });
});
it("valid durable receipt and no-url provider redirect retains verification", () => {
  expect(resolveThankYouState(null, [JSON.stringify({ orderId: durable, durable: true })]).durable).toBe(true);
});
import { resolveThankYouOrderId, isKashierFailureRedirect, isLegacyCardReceipt, CHECKOUT_FAILURE_PATH } from "@/lib/checkoutThankYouState";
it("prefers merchantOrderId when Kashier's redirect orderId is Kashier's own UUID (wallet payments)", () => {
  expect(resolveThankYouOrderId("c1adc31d-6b61-4426-b56c-42e710cffd8c", "WIND-70866-7G")).toBe("WIND-70866-7G");
});
it("keeps the normal orderId param when it is already ours", () => {
  expect(resolveThankYouOrderId("WIND-92581-R7", null)).toBe("WIND-92581-R7");
});
it("keeps durable ids", () => {
  expect(resolveThankYouOrderId("WIND-D-12345678-1234-4123-8123-123456789012", null)).toBe("WIND-D-12345678-1234-4123-8123-123456789012");
});
it("returns null when no param looks like our id, so the stored receipt is used", () => {
  expect(resolveThankYouOrderId("c1adc31d-6b61-4426-b56c-42e710cffd8c", null)).toBe(null);
  expect(resolveThankYouOrderId(null, null)).toBe(null);
});

it("recognizes Kashier's failure redirect, including case differences", () => {
  expect(isKashierFailureRedirect("FAILURE")).toBe(true);
  expect(isKashierFailureRedirect("failure")).toBe(true);
  expect(isKashierFailureRedirect("SUCCESS")).toBe(false);
  expect(isKashierFailureRedirect(null)).toBe(false);
});

it("uses the real failure page path", () => {
  expect(CHECKOUT_FAILURE_PATH).toBe("/failure");
});

it("only treats card receipts as legacy card confirmations", () => {
  expect(isLegacyCardReceipt({ paymentMethod: "card" })).toBe(true);
  expect(isLegacyCardReceipt({ paymentMethod: "card_success" })).toBe(true);
  expect(isLegacyCardReceipt({ paymentMethod: "cod" })).toBe(false);
  expect(isLegacyCardReceipt({ paymentMethod: "instapay" })).toBe(false);
  expect(isLegacyCardReceipt(null)).toBe(false);
});

describe("الإيصال الفوري للطلب المؤكَّد من رد الإرسال", () => {
  const codReceipt = { orderId: "WIND-D-1", durable: true, paymentMethod: "cod", status: "confirmed", confirmedByServer: true };

  it("COD مؤكَّد من السيرفر: يُرسم الإيصال بلا شاشة تحقق", () => {
    expect(rendersReceiptBeforeVerification(codReceipt)).toBe(true);
    expect(initialThankYouVerification({ orderId: "WIND-D-1", receipt: codReceipt })).toBeNull();
  });

  it("البطاقة: التحقق يبقى كما هو", () => {
    const cardReceipt = { ...codReceipt, paymentMethod: "card", status: "pending_payment" };
    expect(rendersReceiptBeforeVerification(cardReceipt)).toBe(false);
    expect(initialThankYouVerification({ orderId: "WIND-D-1", receipt: cardReceipt })).toBe("جاري التحقق من بيانات الطلب.");
  });

  it("بلا وسم تأكيد السيرفر: لا إيصال فوري", () => {
    expect(rendersReceiptBeforeVerification({ ...codReceipt, confirmedByServer: undefined })).toBe(false);
    expect(initialThankYouVerification({ orderId: "WIND-D-1", receipt: { ...codReceipt, confirmedByServer: undefined } })).toBe("جاري التحقق من بيانات الطلب.");
  });

  it("طلب قديم (بلا WIND-D-): لا شاشة تحقق أصلًا", () => {
    expect(initialThankYouVerification({ orderId: "WIND-12345-AB", receipt: null })).toBeNull();
  });
});
