// @vitest-environment jsdom
// صفحة فشل الدفع: تقول بوضوح إن الدفع لم يكتمل وإن المبلغ لم يُخصم، وتعطي
// طريقًا للعودة إلى الشيك آوت — ولا تحمل أي صياغة تأكيد.
import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/failure" }));
vi.mock("next/link", () => ({ default: (props) => createElement("a", { href: props.href }, props.children) }));
vi.mock("@/context/GlobalLoaderContext", () => ({
  usePageReady: () => ({ signalPageReady: () => {} }),
  useGlobalLoader: () => ({ isVisible: false }),
}));

import FailedPage from "@/app/failure/page";

describe("/failure", () => {
  it("تقول إن الدفع لم يكتمل وإن المبلغ لم يُخصم، وفيها طريق للعودة", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(createElement(FailedPage)); });
    const text = container.textContent || "";

    expect(text).toContain("لم تكتمل عملية الدفع");
    expect(text).toContain("لم يتم خصم أي مبلغ");
    expect(text).toContain("لم يُعتمد طلبك");
    expect(text).not.toContain("تم تأكيد طلبك");
    expect(text).not.toContain("شكراً");
    expect(container.querySelector('a[href="/checkout"]')).not.toBe(null);
    expect(container.querySelector('a[href="/contact"]')).not.toBe(null);
  });
});
