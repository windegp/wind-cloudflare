// @vitest-environment jsdom
// الإشعار لما يتقرأ لازم الخلفية ترجع بيضاء في نفس اللحظة، والهوفر مايبقاش
// بنفس لون «غير مقروء» — وإلا الضغطة مش بتبان.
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
    id, type: "offer", title: `إشعار ${id}`, body: "نص الإشعار",
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 7 * 24 * HOUR).toISOString(),
    active: true, pinned: false, order: 0, audience: "all",
  };
}

let container;
let root;

async function openPanel(list = [notification("a")]) {
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, notifications: list }) }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(NotificationBell)); });
  await act(async () => {});
  await act(async () => {
    container.querySelector('button[aria-label="الإشعارات"]')
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

const row = () => document.querySelector("[data-notif-hover]")?.parentElement;
const bellBadge = () => container.querySelector("[data-notif-badge]");
const panelCount = () => document.querySelector('[role="dialog"] [aria-label="الإشعارات"] span.rounded-full');

describe("خلفية الإشعار عند القراءة", () => {
  beforeEach(() => { window.localStorage.clear(); });

  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("الصف غير المقروء بيبقى ملوّن وعليه نقطة، والهوفر مش نفس اللون", async () => {
    await openPanel();
    const el = row();
    expect(el.className).toContain("bg-[#FCFAF6]");
    expect(document.querySelector("[data-notif-unread-dot]")).not.toBeNull();
    // الهوفر بقى طبقة سوداء شفافة فوق لون الصف، مش لون بيج ثابت
    const hover = document.querySelector("[data-notif-hover]");
    expect(hover.className).toContain("group-hover:opacity-[0.04]");
    expect(el.className).not.toContain("hover:bg-[#F7F3EC]");
  });

  it("الضغطة بتشيل التلوين والنقطة والشارة في نفس اللحظة", async () => {
    await openPanel();
    expect(bellBadge().textContent).toBe("1");

    await act(async () => { row().dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => {});

    expect(row().className).toContain("bg-white");
    expect(row().className).not.toContain("bg-[#FCFAF6]");
    expect(document.querySelector("[data-notif-unread-dot]")).toBeNull();
    expect(bellBadge()).toBeNull();
    expect(panelCount()).toBeNull();
  });

  it("Enter على الصف بيعمل نفس الحاجة", async () => {
    await openPanel();
    expect(bellBadge().textContent).toBe("1");

    await act(async () => {
      row().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => {});

    expect(row().className).toContain("bg-white");
    expect(bellBadge()).toBeNull();
  });

  it("القراءة بتتحفظ في التخزين المحلي فماترجعش غير مقروء بعد إعادة التحميل", async () => {
    await openPanel();
    await act(async () => { row().dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => {});
    expect(JSON.parse(window.localStorage.getItem("wind_notif_read_v1"))).toContain("a");
  });
});
