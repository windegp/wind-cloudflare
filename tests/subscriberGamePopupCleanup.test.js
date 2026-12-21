// @vitest-environment jsdom
// عطل حقيقي حصل في الإنتاج: تأثير النافذة كان بيرجع null لما تكون مش مسموحة،
// وReact بيتعامل مع أي قيمة غير undefined كأنها دالة تنظيف ويناديها، فكان
// بيرمي "is not a function" ويموت الشجرة كلها أول ما تعتمديات التأثير تتغير
// (تحميل السلة، أو حذف منتج، أو /checkout). الاختبار ده بيعيد نفس التتابع.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const cart = { items: [], loaded: false };

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/context/CartContext", () => ({
  useCart: () => ({ cartItems: cart.items, cartItemsLoaded: cart.loaded }),
}));
vi.mock("@/context/SettingsContext", () => ({
  useSettings: () => ({
    settings: { promotions: { subscriberGame: { enabled: true, percent: 10, missPercent: 5 } } },
  }),
}));

import SubscriberGamePopup from "@/components/SubscriberGamePopup";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("تأثير النافذة ما بيرجعش null", () => {
  let container = null;
  let root = null;

  beforeEach(() => {
    cart.items = [];
    cart.loaded = false;
    try { localStorage.clear(); } catch {}
    try { sessionStorage.clear(); } catch {}
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    root = null;
    container = null;
  });

  it("survives the cart loading after the popup is blocked", () => {
    expect(() => {
      act(() => root.render(createElement(SubscriberGamePopup)));
    }).not.toThrow();

    // السلة اتحملت: نفس اللي بيحصل عند تحميل الصفحة أو حذف منتج
    cart.loaded = true;
    expect(() => {
      act(() => root.render(createElement(SubscriberGamePopup)));
    }).not.toThrow();
  });

  it("survives an item leaving the cart while the popup is blocked", () => {
    cart.items = [{ id: "a", productId: "p", name: "x", price: 1, qty: 1 }];
    cart.loaded = true;
    act(() => root.render(createElement(SubscriberGamePopup)));

    // آخر منتج خرج من السلة
    cart.items = [];
    expect(() => {
      act(() => root.render(createElement(SubscriberGamePopup)));
    }).not.toThrow();
  });

  it("survives unmounting right after a blocked render", () => {
    act(() => root.render(createElement(SubscriberGamePopup)));
    expect(() => act(() => root.unmount())).not.toThrow();
    root = createRoot(container);
  });
});
