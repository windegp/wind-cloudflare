// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import NotificationBell from "@/components/notifications/NotificationBell";
import IconBadge, { BADGE_POSITION } from "@/components/notifications/IconBadge";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// كلمات عامية أو إنجليزي مش مسموح بيها في أي نص بيظهر للعميل
const COLLOQUIAL = ["مفيش", "مش ", "دلوقتي", "تاني", "شوية", "أوردر", "عشان", "لسه", "كمان", "النهاردة", "بكرة", "امبارح", "تمام", "جاري "];

let container;
let root;

async function mount(element) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(element); });
  await act(async () => {});
}

function dialogText() {
  const dialog = container.querySelector('[role="dialog"]');
  return dialog ? dialog.textContent : "";
}

async function openPanel() {
  const button = container.querySelector('button[aria-label="الإشعارات"]');
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

describe("نصوص بانل الإشعارات", () => {
  beforeEach(() => { window.localStorage.clear(); });

  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
    vi.restoreAllMocks();
  });

  it("حالة مفيش إشعارات بنص فصحى ومفيهاش عامية ولا إنجليزي", async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, notifications: [] }) }));
    await mount(createElement(NotificationBell));
    await openPanel();

    const text = dialogText();
    expect(text).toContain("لا توجد إشعارات جديدة.");
    for (const word of COLLOQUIAL) expect(text).not.toContain(word);
    expect(/[A-Za-z]{3,}/.test(text)).toBe(false);
  });

  it("حالة فشل التحميل بنص فصحى", async () => {
    global.fetch = vi.fn(async () => { throw new Error("boom"); });
    await mount(createElement(NotificationBell));
    await openPanel();

    expect(dialogText()).toContain("تعذّر تحميل الإشعارات الآن. يُرجى المحاولة مرة أخرى بعد قليل.");
  });

  it("عنوان البانل وأزراره بنص فصحى من غير إنجليزي", async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, notifications: [] }) }));
    await mount(createElement(NotificationBell));
    await openPanel();

    const text = dialogText();
    expect(text).toContain("الإشعارات");
    expect(text).not.toContain("جاري التحميل");
  });
});

describe("تطابق شارة السلة وشارة الإشعارات", () => {
  it("نفس المقاس والحدّ والخط والموضع، والفرق بس في اللون", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(createElement("div", null,
        createElement(IconBadge, { count: 2, tone: "dark" }),
        createElement(IconBadge, { count: 1, tone: "alert" }),
      ));
    });

    const [cart, bell] = container.querySelectorAll("span");
    const cartClasses = [...cart.classList].filter((c) => c !== "bg-[#1A1A1A]").sort();
    const bellClasses = [...bell.classList].filter((c) => c !== "bg-[#E11D2E]").sort();

    expect(cartClasses).toEqual(bellClasses);
    expect(cartClasses).toEqual(expect.arrayContaining([
      "h-[18px]", "min-w-[18px]", "border-2", "border-white", "text-[9px]", "font-black",
    ]));
    expect(cartClasses).toEqual(expect.arrayContaining(BADGE_POSITION.split(" ")));

    await act(async () => { root.unmount(); });
    container.remove();
  });
});

describe("قفل بانل الإشعارات", () => {
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
    vi.restoreAllMocks();
  });

  async function openWithItems() {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [{
          id: "a", type: "offer", title: "عرض", body: "نص",
          startsAt: new Date(Date.now() - 60000).toISOString(),
          endsAt: new Date(Date.now() + 86400000).toISOString(),
          active: true, pinned: false, order: 0, audience: "all",
        }],
      }),
    }));
    await mount(createElement(NotificationBell));
    await openPanel();
  }

  function afterOpeningGrace() {
    const base = Date.now();
    return vi.spyOn(Date, "now").mockReturnValue(base + 1000);
  }

  it("السكرول في الصفحة بيقفل البانل", async () => {
    await openWithItems();
    expect(dialogText()).toContain("عرض");
    const spy = afterOpeningGrace();

    await act(async () => { window.dispatchEvent(new Event("scroll")); });
    await act(async () => {});

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    spy.mockRestore();
  });

  it("السكرول جوّه قايمة الإشعارات مايقفلش البانل", async () => {
    await openWithItems();
    const list = container.querySelector("[data-notif-list]");
    expect(list).not.toBeNull();
    const spy = afterOpeningGrace();

    await act(async () => { list.dispatchEvent(new Event("scroll", { bubbles: true })); });
    await act(async () => {});

    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    spy.mockRestore();
  });

  it("الضغط بره البانل بيقفله", async () => {
    await openWithItems();
    const overlay = [...container.querySelectorAll("div")].find((el) => el.classList.contains("fixed") && el.classList.contains("inset-0"));
    expect(overlay).toBeTruthy();

    await act(async () => { overlay.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => {});

    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("Escape لسه بيقفل البانل", async () => {
    await openWithItems();

    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => {});

    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
