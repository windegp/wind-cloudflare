// Tests for src/lib/whatsappTextFormat.js — the display-only line
// formatter behind the admin conversation view. It decides which lines
// WhatsApp would render bold; it never changes the stored text.
import { describe, expect, it } from "vitest";

import { splitWhatsappLines } from "@/lib/whatsappTextFormat";

describe("splitWhatsappLines", () => {
  it("marks a line wrapped in single asterisks as bold and drops them", () => {
    expect(splitWhatsappLines("*تم تأكيد الطلب!*")).toEqual([
      { text: "تم تأكيد الطلب!", bold: true },
    ]);
  });

  it("keeps a line with another asterisk inside exactly as it is", () => {
    expect(splitWhatsappLines("*خصم *٤٠٪* اليوم*")).toEqual([
      { text: "*خصم *٤٠٪* اليوم*", bold: false },
    ]);
  });

  it("keeps a customer message with a single leading asterisk literal", () => {
    expect(splitWhatsappLines("*لسه مستني الطلب")).toEqual([
      { text: "*لسه مستني الطلب", bold: false },
    ]);
  });

  it("keeps an empty line as an empty line", () => {
    expect(splitWhatsappLines("")).toEqual([{ text: "", bold: false }]);
    expect(splitWhatsappLines("أهلاً\n\nشكراً")).toEqual([
      { text: "أهلاً", bold: false },
      { text: "", bold: false },
      { text: "شكراً", bold: false },
    ]);
  });

  it("keeps a line that is only ** literal", () => {
    expect(splitWhatsappLines("**")).toEqual([{ text: "**", bold: false }]);
    expect(splitWhatsappLines("*  *")).toEqual([{ text: "*  *", bold: false }]);
  });

  it("handles the three-line auto-reply: only the first line is bold", () => {
    expect(
      splitWhatsappLines(
        "*تم تأكيد الطلب!*\nطلبك رقم #1003 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
      ),
    ).toEqual([
      { text: "تم تأكيد الطلب!", bold: true },
      { text: "طلبك رقم #1003 من WIND Shopping تم تأكيده ✅", bold: false },
      { text: "شكراً لثقتك", bold: false },
    ]);
  });

  it("treats a lone asterisk and a single character line as literal", () => {
    expect(splitWhatsappLines("*")).toEqual([{ text: "*", bold: false }]);
    expect(splitWhatsappLines("*a*")).toEqual([{ text: "a", bold: true }]);
  });

  it("survives a missing text", () => {
    expect(splitWhatsappLines(undefined)).toEqual([{ text: "", bold: false }]);
    expect(splitWhatsappLines(null)).toEqual([{ text: "", bold: false }]);
  });
});
