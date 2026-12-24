// @vitest-environment jsdom
// الدفع يُرفض في كاشير (رصيد غير كافٍ) بعد أن نجح إنشاء الطلب على السيرفر:
// صفحة الشكر يجب أن تعرض حالة فشل صريحة، وألا تعرض جملة تأكيد أبدًا.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const ORDER = "WIND-D-22222222-3333-4444-8555-666666666666";
const state = { search: `orderId=${ORDER}` };

vi.mock("next/navigation", () => ({
  usePathname: () => "/thank-you",
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("next/link", () => ({ default: (props) => createElement("a", { href: props.href }, props.children) }));
vi.mock("@/context/CartContext", () => ({ useCart: () => ({ clearCart: vi.fn() }) }));
vi.mock("@/context/GlobalLoaderContext", () => ({ usePageReady: () => ({ signalPageReady: () => {} }), useGlobalLoader: () => ({ isVisible: false }) }));
vi.mock("@/lib/fbTrack", () => ({ fbTrack: vi.fn() }));
vi.mock("@/lib/ttTrack", () => ({ ttTrack: vi.fn(), buildTtUserData: () => ({}) }));
vi.mock("@/lib/gaTrack", () => ({ gaPurchase: vi.fn() }));

import ThankYouPage from "@/app/thank-you/page";

// الإيصال كما يخزّنه الشيك آوت لمحاولة بطاقة: بلا حقل status وبلا confirmedByServer.
function cardReceipt() {
  return JSON.stringify({
    orderId: ORDER, durable: true, quoteToken: "payload.signature", paymentMethod: "card",
    total: 370, orderNumber: 1874, formData: { firstName: "إسلام" },
  });
}

const FAILURE_RETURN =
  `orderId=${ORDER}&merchantOrderId=${ORDER}&paymentStatus=FAILURE&transactionId=TX-9&amount=370.00&currency=EGP&signature=${"b".repeat(64)}`;

async function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(ThankYouPage)); });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  return container;
}

const calls = () => global.fetch.mock.calls.map(([url]) => String(url));

function mockFetch({ verify, status } = {}) {
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes("/api/checkout-verify")) {
      return verify || { ok: true, json: async () => ({ status: "unverified" }) };
    }
    return status || { ok: true, json: async () => ({ status: "pending_payment" }) };
  });
}

beforeEach(() => {
  sessionStorage.clear(); localStorage.clear();
  state.search = `orderId=${ORDER}`;
  mockFetch();
});

describe("دفع بطاقة مرفوض", () => {
  it("رجوع FAILURE موقَّع: حالة فشل صريحة، ولا جملة تأكيد", async () => {
    state.search = FAILURE_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    mockFetch({
      verify: { ok: true, json: async () => ({ status: "failed" }) },
      status: { ok: true, json: async () => ({ status: "pending_payment" }) },
    });

    const container = await render();
    const text = container.textContent || "";

    expect(text).toContain("لم تكتمل عملية الدفع");
    expect(text).toContain("لم يتم خصم المبلغ");
    expect(text).not.toContain("تم تأكيد طلبك");
    expect(text).not.toContain("هتوصلك رسالة تأكيد");
    expect(text).not.toContain("شكراً");
    expect(text).not.toContain("جارٍ تأكيد الدفع لدى البنك");
    expect(text).toContain("1874");
    expect(container.querySelector('a[href="/checkout"]')).not.toBe(null);
  });

  it("رجوع FAILURE لكن السيرفر يقول مدفوع: المؤكَّد يتقدّم على الفشل", async () => {
    state.search = FAILURE_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    mockFetch({
      verify: { ok: true, json: async () => ({ status: "failed" }) },
      status: { ok: true, json: async () => ({ status: "paid", total: 370, orderNumber: 1874 }) },
    });

    const text = (await render()).textContent || "";
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).not.toContain("لم تكتمل عملية الدفع");
  });

  it("بطاقة بلا حالة وبلا رجوع فشل: بانتظار، وليست مؤكَّدة", async () => {
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    const text = (await render()).textContent || "";
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
    expect(text).not.toContain("تم تأكيد طلبك");
  });

  it("COD مؤكَّد يبقى مؤكَّدًا بلا استدعاء مسار التحقق", async () => {
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({
      orderId: ORDER, durable: true, quoteToken: "payload.signature", paymentMethod: "cod",
      status: "confirmed", confirmedByServer: true, total: 370, orderNumber: 1874,
      formData: { firstName: "إسلام" },
    }));
    const text = (await render()).textContent || "";
    expect(calls().filter((url) => url.includes("/api/checkout-verify"))).toHaveLength(0);
    expect(text).toContain("تم تأكيد طلبك");
  });
});
