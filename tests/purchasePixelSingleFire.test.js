// Purchase في المتصفح بيطلع مرة واحدة في كل رحلة:
//  - المسار القديم (غير الـdurable): الشيك آوت بيطلق البكسل ويحفظ علامة
//    `purchase_sent_<orderId>`، فصفحة الشكر ما تطلقش نسخة تانية.
//  - المسار الـdurable: الشيك آوت بينتقل لصفحة الشكر قبل أي إطلاق، فصفحة
//    الشكر وحدها هي اللي بتطلق نسخة المتصفح.
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { receiptStorageKey } from "@/lib/thankYouReceiptStore";

const ORDER = "WIND-D-77777777-6666-4555-8444-333333333333";
const state = { search: `orderId=${ORDER}` };
const pixel = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  usePathname: () => "/thank-you",
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("next/link", () => ({ default: (props) => createElement("a", { href: props.href }, props.children) }));
vi.mock("@/context/CartContext", () => ({ useCart: () => ({ clearCart: vi.fn() }) }));
vi.mock("@/context/GlobalLoaderContext", () => ({
  usePageReady: () => ({ signalPageReady: () => {} }),
  useGlobalLoader: () => ({ isVisible: false }),
}));
vi.mock("@/lib/fbTrack", () => ({ fbTrack: vi.fn(), fbPixel: pixel }));
vi.mock("@/lib/ttTrack", () => ({ ttTrack: vi.fn(), buildTtUserData: () => ({}) }));
vi.mock("@/lib/gaTrack", () => ({ gaPurchase: vi.fn() }));

import ThankYouPage from "@/app/thank-you/page";

const src = (path) => readFileSync(join(process.cwd(), "src", path), "utf8");

function confirmedReceipt(over = {}) {
  return {
    orderId: ORDER, durable: true, paymentMethod: "cod", status: "confirmed", confirmedByServer: true,
    total: 370, orderNumber: 1895, formData: { firstName: "إسلام" }, ...over,
  };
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
  pixel.mockClear();
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: "confirmed" }) }));
  localStorage.setItem(receiptStorageKey(ORDER), JSON.stringify(confirmedReceipt()));
  localStorage.setItem("wind_receipt_index_v1", JSON.stringify([ORDER]));
});

describe("بكسل Purchase في صفحة الشكر", () => {
  it("بلا علامة: بتطلق نسخة المتصفح مرة واحدة بنفس event_id", async () => {
    await render();
    expect(pixel).toHaveBeenCalledTimes(1);
    expect(pixel.mock.calls[0][0]).toBe("Purchase");
    expect(pixel.mock.calls[0][2]).toBe(`Purchase-${ORDER}`);
  });

  it("العلامة موجودة (المسار القديم أطلق بالفعل): ما بتطلقش نسخة تانية", async () => {
    sessionStorage.setItem(`purchase_sent_${ORDER}`, "1");
    await render();
    expect(pixel).not.toHaveBeenCalled();
  });

  it("طلب تجريبي: ما بتطلقش ولا بتحفظ علامة", async () => {
    localStorage.setItem(receiptStorageKey(ORDER), JSON.stringify(confirmedReceipt({ isTest: true })));
    await render();
    expect(pixel).not.toHaveBeenCalled();
  });
});

describe("المسار القديم في الشيك آوت", () => {
  const page = src("app/checkout/page.js");

  it("بيحفظ علامة صفحة الشكر قبل إطلاق البكسل، وبنفس صيغة المفتاح", () => {
    const guardAt = page.indexOf('sessionStorage.setItem(`purchase_sent_${orderId}`, "1")');
    const pixelAt = page.indexOf('fbPixel("Purchase"');
    expect(guardAt).toBeGreaterThan(-1);
    expect(pixelAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(pixelAt);
  });

  it("العلامة مربوطة بشرط عدم التجريب", () => {
    expect(page).toContain('if (!isTest) sessionStorage.setItem(`purchase_sent_${orderId}`, "1");');
  });

  it("صفحة الشكر بتفحص نفس المفتاح بنفس الصيغة", () => {
    expect(src("app/thank-you/page.js")).toContain("const purchaseGuardKey = `purchase_sent_${parsed.orderId}`;");
  });
});
