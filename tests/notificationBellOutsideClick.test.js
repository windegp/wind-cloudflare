// @vitest-environment jsdom
// ضغطة برّه بانل الإشعارات لازم تقفله. الاختبارات دي بتشتغل على المستند نفسه
// (مش على الطبقة الخلفية) عشان الإصلاح الحقيقي هو مستمع pointerdown عام.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import NotificationBell from "@/components/notifications/NotificationBell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 3600000;

function notification(id) {
  const start = Date.now() - HOUR;
  return {
    id,
    type: "offer",
    title: `إشعار ${id}`,
    body: "نص الإشعار",
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 7 * 24 * HOUR).toISOString(),
    active: true,
    pinned: false,
    order: 0,
    audience: "all",
  };
}

function mockFetch(list) {
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, notifications: list }) }));
}

let container;
let root;

async function renderBell() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(NotificationBell)); });
  await act(async () => {});
}

const dialog = () => document.querySelector('[role="dialog"]');
const bellButton = () => container.querySelector('button[aria-label="الإشعارات"]');

async function click(el) {
  await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}

// نفس الحدث اللي بيطلع من الماوس واللمس على السواء
async function pointerDown(el) {
  await act(async () => { el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
}

async function pressEscape() {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
}

describe("إغلاق بانل الإشعارات بضغطة برّه", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockFetch([notification("a")]);
  });

  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("الزرار بيفتح ويقفل البانل", async () => {
    await renderBell();
    await click(bellButton());
    expect(dialog()).not.toBeNull();
    await click(bellButton());
    expect(dialog()).toBeNull();
  });

  it("ضغطة على جسم الصفحة بتقفل البانل", async () => {
    await renderBell();
    await click(bellButton());
    expect(dialog()).not.toBeNull();

    await pointerDown(document.body);

    expect(dialog()).toBeNull();
  });

  it("ضغطة على أيقونة تانية في الهيدر بتقفله", async () => {
    await renderBell();
    const cartButton = document.createElement("button");
    cartButton.setAttribute("aria-label", "السلة");
    document.body.appendChild(cartButton);
    await click(bellButton());

    await pointerDown(cartButton);

    expect(dialog()).toBeNull();
  });

  it("ضغطة جوّه البانل مابتقفلوش", async () => {
    await renderBell();
    await click(bellButton());
    const list = dialog().querySelector("[data-notif-list]");

    await pointerDown(list);

    expect(dialog()).not.toBeNull();
  });

  it("Escape بيقفل البانل", async () => {
    await renderBell();
    await click(bellButton());

    await pressEscape();

    expect(dialog()).toBeNull();
  });

  it("البانل والطبقة بيترندروا على body مش جوّه النافبار", async () => {
    // النافبار عنده transform (بيتحرك مع السكرول)، وأي عنصر fixed جوّاه
    // بيتموضع بالنسبة له مش للشاشة — وده اللي كان بيخلي الطبقة تغطي
    // شريط النافبار بس والضغطات على الصفحة توصل للصفحة مش للطبقة.
    await renderBell();
    await click(bellButton());

    expect(container.contains(dialog())).toBe(false);
    expect(dialog().parentElement).toBe(document.body);
  });
});
