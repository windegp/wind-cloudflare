// @vitest-environment jsdom
// إعادة فتح صفحة الشكر بعد أن يموت التاب: الإيصال المؤكَّد يبقى معروضًا،
// ولا تعود شاشة تحقق ولا زر «تحقق مرة أخرى» ولا تحذير يهدم طلبًا تم.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { receiptStorageKey } from "@/lib/thankYouReceiptStore";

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

const ALARM = "لا تعتمد على صفحة الشكر وحدها كإثبات للدفع";

function paidReceipt(over = {}) {
  return {
    orderId: ORDER, durable: true, paymentMethod: "cod", status: "confirmed", confirmedByServer: true,
    total: 1660, orderNumber: 1863, formData: { firstName: "إسلام" }, ...over,
  };
}

function persistReceipt(receipt) {
  localStorage.setItem(receiptStorageKey(receipt.orderId), JSON.stringify(receipt));
  localStorage.setItem("wind_receipt_index_v1", JSON.stringify([receipt.orderId]));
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

beforeEach(() => {
  state.search = `orderId=${ORDER}`;
  sessionStorage.clear(); localStorage.clear();
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: "pending" }) }));
});

describe("إعادة فتح صفحة الشكر لطلب مؤكَّد", () => {
  it("إيصال محفوظ في التخزين الدائم وحده: الإيصال يُعرض بلا شاشة تحقق", async () => {
    persistReceipt(paidReceipt());
    const text = await render();
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).not.toContain(ALARM);
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).toContain("1863");
  });

  it("لا زر «تحقق مرة أخرى» ولا تحذير لطلب مؤكَّد", async () => {
    persistReceipt(paidReceipt());
    const text = await render();
    expect(text).not.toContain("تحقق مرة أخرى");
    expect(text).not.toContain(ALARM);
  });

  it("بطاقة مدفوعة محفوظة: الإيصال مدفوع بلا شاشة تحقق", async () => {
    persistReceipt(paidReceipt({ paymentMethod: "card", status: "paid" }));
    const text = await render();
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).not.toContain("بانتظار تأكيد الدفع");
  });

  it("لا نسخة محلية إطلاقًا: نص محايد بلا تحذير وبلا ادعاء دفع", async () => {
    const text = await render();
    expect(text).toContain("طلبك محفوظ");
    expect(text).toContain("تتبّع طلبك");
    expect(text).not.toContain(ALARM);
    expect(text).not.toContain("تحقق مرة أخرى");
    expect(text).not.toContain("تم تأكيد طلبك");
  });

  it("فشل قراءة الحالة لطلب مؤكَّد: يبقى الإيصال مع سطر محايد", async () => {
    persistReceipt(paidReceipt());
    global.fetch = vi.fn(async () => { throw new Error("offline"); });
    const text = await render();
    expect(text).toContain("تم تأكيد طلبك");
    expect(text).toContain("آخر حالة محفوظة");
    expect(text).not.toContain(ALARM);
  });

  it("أول عودة من كاشير: لا شاشة تحقق في أول رسم إطلاقًا", async () => {
    // إيصال المحاولة موجود (كما في العودة الحقيقية) وحالته pending_payment،
    // وطلب الحالة لا يرد أبدًا: أول ما يُرسم يجب أن يكون الإيصال بحالته
    // المنتظرة، لا شاشة «التحقق من الطلب» ولا زر إعادة الفحص.
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify(paidReceipt({ paymentMethod: "card", status: "pending_payment", confirmedByServer: false })));
    global.fetch = vi.fn(() => new Promise(() => {}));
    const text = await render();
    expect(text).not.toContain("التحقق من الطلب");
    expect(text).not.toContain("تحقق مرة أخرى");
    expect(text).not.toContain(ALARM);
    expect(text).toContain("تم حفظ طلبك، وهو بانتظار تأكيد الدفع");
  });

  it("تأكيد جديد يُحفظ محليًا فلا يعود الطلب مجهولًا بعد إغلاق التاب", async () => {
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify(paidReceipt()));
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: "confirmed", total: 1660, orderNumber: 1863 }) }));
    await render();
    expect(JSON.parse(localStorage.getItem(receiptStorageKey(ORDER)) || "null")).toMatchObject({ orderId: ORDER, status: "confirmed" });
  });

  it("طلب ما زال قيد الدفع: تبقى شاشة الانتظار وزر إعادة الفحص", async () => {
    persistReceipt(paidReceipt({ status: "pending_payment", confirmedByServer: false }));
    const text = await render();
    expect(text).toContain("حالة الدفع لا تزال قيد التحقق");
    expect(text).toContain("تحقق مرة أخرى");
    expect(text).not.toContain(ALARM);
  });
});
