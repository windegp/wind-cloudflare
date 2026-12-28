// @vitest-environment jsdom
// زر جوجل: لازم يستخدم زر جوجل الرسمي (renderButton) مش One Tap،
// وما يستدعيش initialize أكتر من مرة، وما يعرضش رسالة «تعذّر التحميل»
// لما السكربت يكون محمّل.
import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";

const mocks = vi.hoisted(() => ({ initialize: vi.fn(), renderButton: vi.fn(), prompt: vi.fn() }));

beforeEach(() => {
  mocks.initialize.mockReset();
  mocks.renderButton.mockReset().mockImplementation((el) => { el.innerHTML = '<div data-official="1"></div>'; });
  mocks.prompt.mockReset();
  globalThis.window.google = { accounts: { id: mocks } };
});
afterEach(() => { delete globalThis.window.google; });

async function mount() {
  const { default: GoogleSignInButton } = await import("@/app/account/login/GoogleSignInButton");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(React.createElement(GoogleSignInButton, { onCredential: () => {} })); });
  await act(async () => { await Promise.resolve(); });
  return { host, root };
}

describe("زر Google على صفحة الدخول", () => {
  it("بيرسم زر جوجل الرسمي وبيعمل initialize مرة واحدة، وبلا prompt", async () => {
    const { host } = await mount();
    expect(mocks.initialize).toHaveBeenCalledTimes(1);
    expect(mocks.renderButton).toHaveBeenCalledTimes(1);
    const opts = mocks.renderButton.mock.calls[0][1];
    expect(opts).toMatchObject({ type: "standard", size: "large", text: "continue_with", locale: "ar" });
    expect(mocks.prompt).not.toHaveBeenCalled();
    expect(host.querySelector('[data-official="1"]')).not.toBeNull();
  });

  it("ما بيعرضش رسالة فشل لما السكربت محمّل", async () => {
    const { host } = await mount();
    expect(host.textContent).not.toContain("تعذّر تحميل خدمة Google");
  });
});
