// @vitest-environment jsdom
// صفحة الشكر مع رجوع كاشير موقَّع: البطاقة تُرسم مدفوعة فورًا فقط حين يجيب
// /api/checkout-verify بـpaid؛ وأي جواب آخر يُبقي الصياغة الأمينة. COD كما هو.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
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

const SIGNED_RETURN = `orderId=${ORDER}&merchantOrderId=${ORDER}&paymentStatus=SUCCESS&transactionId=TX-1&amount=1660.00&currency=EGP&signature=${"a".repeat(64)}`;

function receipt(overrides = {}) {
  return JSON.stringify({
    orderId: ORDER, durable: true, quoteToken: "payload.signature", paymentMethod: "card",
    status: "pending_payment", confirmedByServer: false, total: 1660, orderNumber: 1863,
    formData: { firstName: "إسلام" }, ...overrides,
  });
}

async function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(ThankYouPage)); });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  return container.textContent || "";
}

const calls = () => global.fetch.mock.calls.map(([url]) => String(url));
const verifyCalls = () => calls().filter((url) => url.includes("/api/checkout-verify"));
const statusCalls = () => calls().filter((url) => url.includes("/api/checkout-status"));

function mockFetch({ verify, status } = {}) {
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes("/api/checkout-verify")) return verify || { ok: true, json: async () => ({ status: "unverified" }) };
    return status || { ok: true, json: async () => ({ status: "pending" }) };
  });
}

beforeEach(() => {
  state.search = `orderId=${ORDER}`;
  sessionStorage.clear(); localStorage.clear();
  mockFetch();
});

describe("رجوع كاشير الموقَّع في صفحة الشكر", () => {
  it("توقيع صحيح ومبلغ مطابق: الإيصال مدفوع فورًا بلا شاشة تحقق", async () => {
    state.search = SIGNED_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", receipt());
    mockFetch({ verify: { ok: true, json: async () => ({ status: "paid", total: 1660, orderNumber: 1863 }) } });
    const text = await render();
    expect(verifyCalls()).toHaveLength(1);
    expect(statusCalls()).toHaveLength(0);
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).not.toContain("بانتظار تأكيد الدفع");
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).toContain("1863");
  });

  it("توقيع غير صحيح: لا paid، والصياغة الأمينة تبقى", async () => {
    state.search = SIGNED_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", receipt());
    mockFetch({ verify: { ok: true, json: async () => ({ status: "unverified" }) } });
    const text = await render();
    expect(verifyCalls()).toHaveLength(1);
    expect(statusCalls()).toHaveLength(1);
    // لا شاشة تحقق: الإيصال يبقى معروضًا بحالته المنتظرة مع سطر هادئ.
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
    expect(text).toContain("حالة الدفع لا تزال قيد التحقق");
  });

  it("تعذّر التحقق (شبكة): يكمل بالاستطلاع ولا يدّعي دفعًا", async () => {
    state.search = SIGNED_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", receipt());
    global.fetch = vi.fn(async (url) => {
      if (String(url).includes("/api/checkout-verify")) throw new Error("network");
      return { ok: true, json: async () => ({ status: "pending" }) };
    });
    const text = await render();
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
    expect(text).not.toContain("تم تأكيد طلبك");
  });

  it("بطاقة بلا معاملات رجوع: نفس السلوك السابق بلا استدعاء مسار التحقق", async () => {
    sessionStorage.setItem("wind_durable_request_v1", receipt());
    const text = await render();
    expect(verifyCalls()).toHaveLength(0);
    expect(statusCalls()).toHaveLength(1);
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
  });

  it("COD كما هو: الإيصال مباشرة ولا يُستدعى مسار التحقق", async () => {
    state.search = SIGNED_RETURN;
    sessionStorage.setItem("wind_durable_request_v1", receipt({ paymentMethod: "cod", status: "confirmed", confirmedByServer: true }));
    mockFetch({ status: { ok: true, json: async () => ({ status: "confirmed", total: 1660, orderNumber: 1863 }) } });
    const text = await render();
    expect(verifyCalls()).toHaveLength(0);
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("1863");
  });
});
