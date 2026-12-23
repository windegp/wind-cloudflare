// @vitest-environment jsdom
// صفحة الشكر: طلب غير بطاقة أكّده السيرفر في رد الإرسال ⇒ الإيصال يُرسم بلا
// شاشة «جارٍ التحقق»؛ والبطاقة تبقى على شاشة التحقق حتى الويب هوك.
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

function receipt(overrides = {}) {
  return JSON.stringify({
    orderId: ORDER, durable: true, paymentMethod: "cod", status: "confirmed",
    confirmedByServer: true, total: 1660, orderNumber: 1863, formData: { firstName: "إسلام" }, ...overrides,
  });
}

async function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(ThankYouPage)); });
  await act(async () => { await Promise.resolve(); });
  return container.textContent || "";
}

beforeEach(() => {
  state.search = `orderId=${ORDER}`;
  sessionStorage.clear(); localStorage.clear();
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: "confirmed", total: 1660, orderNumber: 1863 }) }));
});

describe("صفحة الشكر للطلب المؤكَّد", () => {
  it("COD مؤكَّد من رد الإرسال: الإيصال مباشرة — حتى قبل أن يرد فحص الحالة", async () => {
    sessionStorage.setItem("wind_durable_request_v1", receipt());
    // الفحص في الخلفية لا يرد أبدًا: الإيصال يجب أن يظهر رغم ذلك، وإلا فالفوري وهم.
    global.fetch = vi.fn(() => new Promise(() => {}));
    const text = await render();
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("1863");
    expect(global.fetch).toHaveBeenCalled();
  });

  it("COD: ردّ قراءة مخالف لا يهدم إيصالًا أكّده السيرفر سابقًا", async () => {
    sessionStorage.setItem("wind_durable_request_v1", receipt());
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: "pending" }) }));
    const text = await render();
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).toContain("آخر حالة محفوظة");
    expect(text).not.toContain("لا تعتمد على صفحة الشكر");
  });

  it("البطاقة: الإيصال يبقى معروضًا بحالته المنتظرة بلا شاشة تحقق", async () => {
    sessionStorage.setItem("wind_durable_request_v1", receipt({ paymentMethod: "card", status: "pending_payment", confirmedByServer: false }));
    const text = await render();
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
  });
});
