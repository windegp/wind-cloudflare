// @vitest-environment jsdom
// الدفع يُرفض في كاشير (رصيد غير كافٍ) بعد أن نجح إنشاء الطلب على السيرفر:
// العميل يُوجَّه إلى /failure، وصفحة الشكر لا تعرض جملة تأكيد أبدًا لأي حالة
// غير مدفوعة، وتعيد المحاولة بنفس معرّف المحاولة فلا يتكرر الطلب.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const ORDER = "WIND-D-22222222-3333-4444-8555-666666666666";
const ATTEMPT_KEY = "wind_durable_checkout_attempt_v1";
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

let replace;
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
  replace = vi.fn();
  const original = window.location;
  delete window.location;
  window.location = { ...original, replace, assign: replace };
});

describe("دفع بطاقة مرفوض", () => {
  it("رجوع FAILURE موقَّع: تحويل إلى /failure، ولا جملة تأكيد في أي حال", async () => {
    state.search = FAILURE_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    mockFetch({
      verify: { ok: true, json: async () => ({ status: "failed" }) },
      status: { ok: true, json: async () => ({ status: "pending_payment" }) },
    });

    const text = (await render()).textContent || "";

    expect(replace).toHaveBeenCalledWith("/failure");
    expect(text).not.toContain("تم تأكيد طلبك");
    expect(text).not.toContain("هتوصلك رسالة تأكيد");
    expect(text).not.toContain("شكراً");
    expect(text).not.toContain("جارٍ تأكيد الدفع لدى البنك");
  });

  it("التحويل لا يمسح معرّف المحاولة ولا الطلب المحفوظ (إعادة المحاولة بنفس المعرّف)", async () => {
    state.search = FAILURE_RETURN;
    localStorage.setItem(ATTEMPT_KEY, ORDER);
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    mockFetch({
      verify: { ok: true, json: async () => ({ status: "failed" }) },
      status: { ok: true, json: async () => ({ status: "pending_payment" }) },
    });

    await render();

    expect(replace).toHaveBeenCalledWith("/failure");
    expect(localStorage.getItem(ATTEMPT_KEY)).toBe(ORDER);
    expect(JSON.parse(sessionStorage.getItem("wind_durable_request_v1")).orderId).toBe(ORDER);
  });

  it("رجوع FAILURE لكن السيرفر يقول مدفوع: لا تحويل، والإيصال يُعرض مؤكَّدًا", async () => {
    state.search = FAILURE_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    mockFetch({
      verify: { ok: true, json: async () => ({ status: "failed" }) },
      status: { ok: true, json: async () => ({ status: "paid", total: 370, orderNumber: 1874 }) },
    });

    const text = (await render()).textContent || "";
    expect(replace).not.toHaveBeenCalled();
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).not.toContain("لم تكتمل عملية الدفع");
  });

  it("بطاقة بلا حالة وبلا رجوع فشل: تبقى على صفحة الشكر في حالة انتظار، بلا تأكيد", async () => {
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    const text = (await render()).textContent || "";
    expect(replace).not.toHaveBeenCalled();
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
    expect(text).not.toContain("تم تأكيد طلبك");
  });

  it("طلب غير مؤكَّد: لا «شكراً» في العنوان ولا علامة صح", async () => {
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    const container = await render();
    const text = container.textContent || "";
    expect(text).toContain("طلبك محفوظ");
    expect(text).not.toContain("شكراً");
    // علامة الصح هي المسار الوحيد في رأس الصفحة؛ الغائب هنا هو مسارها.
    expect(container.innerHTML).not.toContain("M5 12.5l4.5 4.5L19 7.5");
    expect(container.innerHTML).toContain('data-neutral="true"');
  });

  it("طلب مؤكَّد: يبقى «شكراً» وعلامة الصح", async () => {
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({
      orderId: ORDER, durable: true, quoteToken: "payload.signature", paymentMethod: "cod",
      status: "confirmed", confirmedByServer: true, total: 370, orderNumber: 1874,
      formData: { firstName: "إسلام" },
    }));
    const container = await render();
    const text = container.textContent || "";
    expect(text).toContain("شكراً يا إسلام!");
    expect(container.innerHTML).toContain("M5 12.5l4.5 4.5L19 7.5");
    expect(container.innerHTML).not.toContain('data-neutral="true"');
  });

  it("رجوع غير متحقَّق منه (unverified) بلا FAILURE: يبقى على صفحة الشكر في حالة انتظار", async () => {
    state.search = `orderId=${ORDER}&merchantOrderId=${ORDER}&paymentStatus=SUCCESS&signature=${"c".repeat(64)}`;
    sessionStorage.setItem("wind_durable_request_v1", cardReceipt());
    mockFetch({
      verify: { ok: true, json: async () => ({ status: "unverified" }) },
      status: { ok: true, json: async () => ({ status: "pending_payment" }) },
    });

    const text = (await render()).textContent || "";
    expect(replace).not.toHaveBeenCalled();
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
    expect(text).not.toContain("تم تأكيد طلبك");
    expect(text).not.toContain("هتوصلك رسالة تأكيد");
  });

  it("COD مؤكَّد يبقى مؤكَّدًا بلا استدعاء مسار التحقق ولا تحويل", async () => {
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify({
      orderId: ORDER, durable: true, quoteToken: "payload.signature", paymentMethod: "cod",
      status: "confirmed", confirmedByServer: true, total: 370, orderNumber: 1874,
      formData: { firstName: "إسلام" },
    }));
    const text = (await render()).textContent || "";
    expect(calls().filter((url) => url.includes("/api/checkout-verify"))).toHaveLength(0);
    expect(replace).not.toHaveBeenCalled();
    expect(text).toContain("تم تأكيد طلبك");
  });
});
