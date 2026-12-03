// The governorate decides the shipping price, so a change must produce a new
// server quote. The note under the shipping line only appears when the price
// actually moved, and its wording is fixed: no governorate name, no amount.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  SHIPPING_NOTE_TEXT,
  hasGovernorateShippingChange,
  pickNoteBaseline,
} from "@/lib/checkoutShippingNote";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const pageSource = read("../src/app/checkout/page.js");

const quote = (governorate, shipping) => ({ governorate, shipping });

describe("hasGovernorateShippingChange", () => {
  it("reports a note when the governorate and the shipping price both changed", () => {
    expect(hasGovernorateShippingChange(quote("القاهرة", 50), quote("الإسكندرية", 65))).toBe(true);
    expect(hasGovernorateShippingChange(quote("القاهرة", 65), quote("الإسكندرية", 50))).toBe(true);
  });

  it("stays quiet when the two governorates share the same price", () => {
    expect(hasGovernorateShippingChange(quote("القاهرة", 50), quote("الجيزة", 50))).toBe(false);
    expect(hasGovernorateShippingChange(quote("القاهرة", 50), quote("الجيزة", 50.004))).toBe(false);
  });

  it("stays quiet when the governorate did not change", () => {
    expect(hasGovernorateShippingChange(quote("القاهرة", 50), quote("القاهرة", 65))).toBe(false);
  });

  it("stays quiet without a previous quote, or without a governorate", () => {
    expect(hasGovernorateShippingChange(null, quote("الإسكندرية", 65))).toBe(false);
    expect(hasGovernorateShippingChange(quote("", 50), quote("الإسكندرية", 65))).toBe(false);
    expect(hasGovernorateShippingChange(quote("القاهرة", 50), quote("", 65))).toBe(false);
  });

  it("stays quiet when a price is missing or not a number", () => {
    expect(hasGovernorateShippingChange(quote("القاهرة", null), quote("الإسكندرية", 65))).toBe(false);
    expect(hasGovernorateShippingChange(quote("القاهرة", 50), quote("الإسكندرية", "نص"))).toBe(false);
  });

  it("handles free shipping on one side of the change", () => {
    expect(hasGovernorateShippingChange(quote("القاهرة", 0), quote("الإسكندرية", 65))).toBe(true);
  });
});

describe("the note wording", () => {
  it("is exactly the approved sentence, with no governorate and no price", () => {
    expect(SHIPPING_NOTE_TEXT).toBe("تم تحديث سعر الشحن بناءً على محافظتك");
    expect(SHIPPING_NOTE_TEXT).not.toMatch(/\d/);
    expect(SHIPPING_NOTE_TEXT).not.toContain("ج.م");
  });
});

describe("checkout wiring", () => {
  it("uses the shared helper and the fixed text", () => {
    expect(pageSource).toContain("hasGovernorateShippingChange(previous, next)");
    expect(pageSource).toContain("{SHIPPING_NOTE_TEXT}");
    expect(pageSource).not.toContain("تم تحديث سعر الشحن حسب محافظتك");
  });

  it("renders the note right under the shipping line, in both summaries", () => {
    expect((pageSource.match(/shipping-note/g) || []).length).toBe(2);
    const noteBlocks = pageSource.split("shipping-note").slice(1);
    for (const block of noteBlocks) {
      expect(block.slice(0, 400)).toContain("SHIPPING_NOTE_TEXT");
    }
  });

  it("hides shipping and total while the new quote is in flight", () => {
    expect(pageSource).toContain("const shippingPending = requotingShipping && liveEligibleInput && cartItems.length > 0;");
    expect(pageSource).toContain('const shippingText = shippingPending ? "…"');
    expect(pageSource).toContain('const totalText = shippingPending ? "…"');
    // الأرقام القديمة مش بتتعرض في الملخصات ولا على الزر
    expect(pageSource).toContain("{shippingText}");
    expect(pageSource).toContain("{totalText}");
    expect(pageSource).not.toContain("ج.م {shownTotal}.00");
  });

  it("blocks submitting on a stale total", () => {
    expect(pageSource).toContain("disabled={loading || shippingPending}");
  });

  it("marks a re-quote from both the picker and the governorate select", () => {
    const calls = pageSource.match(/beginGovernorateRequote\([^)]*\);/g) || [];
    expect(calls.length).toBe(2);
    expect(calls.some((call) => call.includes("shownShipping"))).toBe(true);
    expect(pageSource).toContain("if (name === 'governorate') {");
  });

  it("never leaves the page stuck if the quote does not come back", () => {
    expect(pageSource).toContain("setTimeout(() => setRequotingShipping(false), 12000)");
  });

  it("takes every displayed price from the server quote, not from the client", () => {
    expect(pageSource).toContain("const shownShipping = liveDisplay.shipping ?? shipping;");
    expect(pageSource).toContain("const shownTotal = liveDisplay.total;");
  });
});

describe("regression: the note must show when the price really moved", () => {
  // البلاغ: العميل غيّر المحافظة والشحن اتغيّر والسعر اتغيّر، والملاحظة ما
  // ظهرتش. السبب إن المقارنة كانت quote-ضد-quote، ومفيش quote سابق أصلًا
  // لو العميل كتب العنوان قبل الإيميل/التليفون. الأساس بقى السعر اللي كان
  // معروض قدام العميل وقت التغيير.
  it("shows the note with no earlier quote, using the price the customer saw", () => {
    const baseline = pickNoteBaseline({
      seenShipping: 50,
      fromGovernorate: "القاهرة",
      previousQuote: null,
    });
    expect(baseline).toEqual({ governorate: "القاهرة", shipping: 50 });
    expect(
      hasGovernorateShippingChange(baseline, { governorate: "الإسكندرية", shipping: 65 }),
    ).toBe(true);
  });

  it("still stays quiet when the seen price equals the new quote", () => {
    const baseline = pickNoteBaseline({ seenShipping: 50, fromGovernorate: "القاهرة" });
    expect(
      hasGovernorateShippingChange(baseline, { governorate: "الإسكندرية", shipping: 50 }),
    ).toBe(false);
  });

  it("falls back to the last quote when the seen price is unknown", () => {
    const previousQuote = { governorate: "القاهرة", shipping: 50 };
    expect(pickNoteBaseline({ seenShipping: undefined, previousQuote })).toBe(previousQuote);
    expect(pickNoteBaseline({ seenShipping: null, previousQuote })).toBe(previousQuote);
    expect(pickNoteBaseline({ seenShipping: "" , previousQuote })).toBe(previousQuote);
  });

  it("returns nothing to compare against when neither side is known", () => {
    expect(pickNoteBaseline({})).toBe(null);
    expect(hasGovernorateShippingChange(pickNoteBaseline({}), { governorate: "الإسكندرية", shipping: 65 })).toBe(false);
  });

  it("uses that baseline in the page", () => {
    expect(pageSource).toContain("pickNoteBaseline({");
    expect(pageSource).toContain("seenShipping: pending.previousShipping");
  });
});
