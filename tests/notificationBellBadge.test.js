// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import NotificationBell from "@/components/notifications/NotificationBell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const READ_KEY = "wind_notif_read_v1";
const CLEARED_KEY = "wind_notif_cleared_v1";
const CACHE_KEY = "wind_notif_cache_v1";
const HOUR = 3600000;

function notification(id, hoursAgo = 1) {
  const start = Date.now() - hoursAgo * HOUR;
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
  const fn = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, notifications: list }) }));
  global.fetch = fn;
  return fn;
}

let container;
let root;

async function renderBell() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(NotificationBell));
  });
  // الـfetch بيكتمل بعد الـeffect، فبنفلش الميكروتاسك مرة كمان
  await act(async () => {});
}

function badgeText() {
  const el = container?.querySelector("[data-notif-badge]");
  return el ? el.textContent : null;
}

describe("شارة الإشعارات عند تحميل الصفحة", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
    vi.restoreAllMocks();
  });

  it("بتظهر بالعدد الصح من غير ما البانل يتفتح", async () => {
    const fetchFn = mockFetch([notification("a"), notification("b", 2), notification("c", 3)]);
    await renderBell();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(badgeText()).toBe("3");
  });

  it("كاش قديم فاضي مايمنعش ظهور الشارة", async () => {
    // زيارة سابقة من غير إشعارات: كاش فاضي ولسه طازة
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), items: [] }));
    const fetchFn = mockFetch([notification("a"), notification("b", 2)]);
    await renderBell();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(badgeText()).toBe("2");
  });

  it("التحميل مابيعلّمش الإشعارات مقروءة", async () => {
    mockFetch([notification("a"), notification("b", 2)]);
    await renderBell();

    expect(badgeText()).toBe("2");
    expect(window.localStorage.getItem(READ_KEY)).toBeNull();
    expect(window.localStorage.getItem(CLEARED_KEY)).toBeNull();
  });

  it("بيحسب غير المقروء بس من قايمة القراءة المحفوظة", async () => {
    window.localStorage.setItem(READ_KEY, JSON.stringify(["a"]));
    mockFetch([notification("a"), notification("b", 2)]);
    await renderBell();

    expect(badgeText()).toBe("1");
  });

  it("مفيش شارة لما كل الإشعارات مقروءة", async () => {
    window.localStorage.setItem(READ_KEY, JSON.stringify(["a"]));
    mockFetch([notification("a")]);
    await renderBell();

    expect(badgeText()).toBeNull();
  });
});
