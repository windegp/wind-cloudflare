// Render tests for the admin thread bubble text (WhatsappMessageText):
// this renders the real component, so a broken element or a missing
// import fails here instead of in the page.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import WhatsappMessageText from "@/components/WhatsappMessageText";

function render(props) {
  return renderToStaticMarkup(createElement(WhatsappMessageText, props));
}

describe("WhatsappMessageText", () => {
  it("renders the three-line auto-reply with a bold first line and no asterisks", () => {
    const html = render({
      text: "*تم تأكيد الطلب!*\nطلبك رقم #1003 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    });
    expect(html).toBe(
      "<strong>تم تأكيد الطلب!</strong>\nطلبك رقم #1003 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    );
    expect(html).not.toContain("*");
  });

  it("keeps a line with another asterisk inside literal", () => {
    const html = render({ text: "*خصم *٤٠٪* اليوم*" });
    expect(html).toBe("*خصم *٤٠٪* اليوم*");
    expect(html).not.toContain("<strong>");
  });

  it("keeps a customer message with a single leading asterisk literal", () => {
    expect(render({ text: "*لسه مستني الطلب" })).toBe("*لسه مستني الطلب");
  });

  it("keeps empty lines and line breaks", () => {
    expect(render({ text: "أهلاً\n\nشكراً" })).toBe("أهلاً\n\nشكراً");
    expect(render({ text: "**" })).toBe("**");
  });

  it("falls back to the placeholder when there is no text", () => {
    expect(render({ text: "", fallback: "رسالة تأكيد الطلب" })).toBe(
      "رسالة تأكيد الطلب",
    );
    expect(render({ fallback: "رسالة تأكيد الطلب" })).toBe(
      "رسالة تأكيد الطلب",
    );
  });

  it("escapes markup in a customer message instead of rendering it", () => {
    const html = render({ text: "<b>خصم</b> & <script>x</script>" });
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<script>");
  });
});
