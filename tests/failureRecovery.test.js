// @vitest-environment jsdom
// صفحة الفشل تتحقق من الحالة قبل الجزم: مدفوع ⇒ إيصال، غير مؤكد ⇒ صياغة
// متحفظة تمنع تكرار الدفع. والتحويل لا يحمل paymentStatus ولا signature، فلا
// تعيده middleware إلى /failure (لا حلقة).
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/failure" }));
vi.mock("next/link", () => ({ default: (props) => createElement("a", { href: props.href }, props.children) }));
vi.mock("@/context/GlobalLoaderContext", () => ({
  usePageReady: () => ({ signalPageReady: () => {} }),
  useGlobalLoader: () => ({ isVisible: false }),
}));

import FailedPage from "@/app/failure/page";
import { middleware } from "@/middleware";
import { NextRequest } from "next/server";
import {
  FAILURE_CHECKING_TEXT, FAILURE_UNCONFIRMED_TEXT, failureOrderId, paidThankYouUrl,
  resolveFailureCheck, storedQuoteToken,
} from "@/lib/failureRecovery";
import { PAYMENT_VIEW, resolveThankYouPaymentView, thankYouBoxCopy } from "@/lib/checkoutThankYouState";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
const CATEGORICAL = "لم يتم خصم أي مبلغ";

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

function mountFailure() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(createElement(FailedPage)); });
  return container;
}

describe("صفحة الفشل: الفحص والقرار", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    localStorage.clear();
  });

  it("حالة مدفوعة: القرار تحويل إلى الإيصال برقم الطلب فقط", () => {
    const outcome = resolveFailureCheck({ ok: true, status: "paid", orderId: ORDER });
    expect(outcome.redirectTo).toBe(`/thank-you?orderId=${ORDER}`);
    expect(outcome.redirectTo).toBe(paidThankYouUrl(ORDER));
  });

  it("التحويل لا يحمل paymentStatus ولا signature، فلا تعيده middleware", () => {
    const target = resolveFailureCheck({ ok: true, status: "confirmed", orderId: ORDER }).redirectTo;
    const url = new URL(target, "https://windeg.com");
    expect(url.searchParams.get("paymentStatus")).toBe(null);
    expect(url.searchParams.get("signature")).toBe(null);
    expect(middleware(new NextRequest(url)).headers.get("location")).toBe(null);
  });

  it("حالة قيد الانتظار: صياغة متحفظة لا تجزم بعدم الخصم", () => {
    const outcome = resolveFailureCheck({ ok: true, status: "pending_payment", orderId: ORDER });
    expect(outcome.redirectTo).toBeUndefined();
    expect(outcome.notice).toBe(FAILURE_UNCONFIRMED_TEXT);
    expect(outcome.notice).not.toContain(CATEGORICAL);
  });

  it("فحص فاشل أو غير متاح: نفس الصياغة المتحفظة", () => {
    for (const outcome of [
      resolveFailureCheck({ ok: false, status: "", orderId: ORDER }),
      resolveFailureCheck({ ok: false, status: "paid", orderId: ORDER }),
      resolveFailureCheck({ ok: true, status: "not_found", orderId: ORDER }),
      resolveFailureCheck({ ok: true, status: "paid", orderId: null }),
    ]) {
      expect(outcome.redirectTo).toBeUndefined();
      expect(outcome.notice).toBe(FAILURE_UNCONFIRMED_TEXT);
    }
  });

  it("رقم الطلب والتوكن من معاملات الرجوع والتخزين للمحاولة نفسها فقط", () => {
    const params = new URLSearchParams(`paymentStatus=FAILURE&orderId=kashier-uuid&merchantOrderId=${ORDER}`);
    expect(failureOrderId(params)).toBe(ORDER);
    expect(failureOrderId(new URLSearchParams("paymentStatus=FAILURE&orderId=kashier-uuid"))).toBe(null);
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({ orderId: "WIND-D-other", quoteToken: "tok-other" }));
    expect(storedQuoteToken(sessionStorage, ORDER)).toBe("");
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({ orderId: ORDER, quoteToken: "tok-1" }));
    expect(storedQuoteToken(sessionStorage, ORDER)).toBe("tok-1");
  });

  it("أثناء الفحص تقول «جارٍ التأكد» ولا تجزم بعدم الخصم", () => {
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({ orderId: ORDER, quoteToken: "tok-1" }));
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    window.history.replaceState(null, "", `/failure?paymentStatus=FAILURE&merchantOrderId=${ORDER}`);
    const container = mountFailure();
    expect(container.textContent).toContain(FAILURE_CHECKING_TEXT);
    expect(container.textContent).not.toContain(CATEGORICAL);
  });

  it("حالة قيد الانتظار من السيرفر: الصياغة المتحفظة على الشاشة", async () => {
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({ orderId: ORDER, quoteToken: "tok-1" }));
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ status: "pending_payment" }) }));
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", `/failure?paymentStatus=FAILURE&merchantOrderId=${ORDER}`);
    const container = mountFailure();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ orderId: ORDER, quoteToken: "tok-1" });
    expect(container.textContent).toContain(FAILURE_UNCONFIRMED_TEXT);
    expect(container.textContent).not.toContain(CATEGORICAL);
    expect(container.querySelector('a[href="/checkout"]')).not.toBe(null);
  });
});

describe("صفحة الشكر: WIND-D- غير المؤكَّد بانتظار", () => {
  it("إيصال بلا وسيلة دفع يُرسم بانتظار لا مؤكَّدًا", () => {
    const view = resolveThankYouPaymentView({ status: undefined, paymentMethod: undefined, durable: true });
    expect(view).toBe(PAYMENT_VIEW.AWAITING);
    expect(thankYouBoxCopy(view).heading).toBe("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
    expect(thankYouBoxCopy(view).heading).not.toContain("تم تأكيد");
  });

  it("طلب COD مؤكَّد لا يتأثر", () => {
    expect(resolveThankYouPaymentView({ status: "confirmed", paymentMethod: "cod", durable: true })).toBe(PAYMENT_VIEW.CONFIRMED);
  });

  it("غير المؤكَّد غير الدائم يبقى كما كان (COD وقت الإرسال)", () => {
    expect(resolveThankYouPaymentView({ status: "", paymentMethod: "cod", durable: false })).toBe(PAYMENT_VIEW.CONFIRMED);
  });
});
