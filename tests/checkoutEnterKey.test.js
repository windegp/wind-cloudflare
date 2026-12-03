import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHECKOUT_FIELD_ORDER,
  isLastCheckoutField,
  isPromoCodeField,
  nextCheckoutField,
  resolveCheckoutEnterAction,
} from "@/lib/checkoutEnterKey";

const pageSource = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");

describe("checkout Enter-key wiring", () => {
  it("handles Enter on the form and keeps the confirm button as submit", () => {
    expect(pageSource).toContain("onKeyDown={handleFormKeyDown}");
    expect(pageSource).toContain('type="submit"');
    expect(pageSource).toContain("resolveCheckoutEnterAction");
  });

  it("marks the text fields for next/done and the promo field for go", () => {
    expect((pageSource.match(/enterKeyHint="next"/g) || []).length).toBeGreaterThanOrEqual(8);
    expect(pageSource).toContain('enterKeyHint="done"');
    expect(pageSource).toContain('name="discountCode"');
    expect(pageSource).toContain('enterKeyHint="go"');
  });
});

describe("checkout Enter-key handling", () => {
  it("moves focus through the field order", () => {
    expect(nextCheckoutField("email")).toBe("firstName");
    expect(nextCheckoutField("city")).toBe("governorate");
    expect(nextCheckoutField("phone")).toBe("altPhone");
    expect(nextCheckoutField("altPhone")).toBe(null);
  });

  it("treats only altPhone as the last field", () => {
    expect(isLastCheckoutField("altPhone")).toBe(true);
    expect(isLastCheckoutField("phone")).toBe(false);
    expect(CHECKOUT_FIELD_ORDER.at(-1)).toBe("altPhone");
  });

  it("moves focus from an ordinary text field", () => {
    expect(resolveCheckoutEnterAction({ tagName: "INPUT", type: "email", name: "email" }))
      .toEqual({ kind: "focus", next: "firstName" });
  });

  it("applies the promo code instead of submitting", () => {
    expect(isPromoCodeField("discountCode")).toBe(true);
    expect(resolveCheckoutEnterAction({ tagName: "INPUT", type: "text", name: "discountCode" }))
      .toEqual({ kind: "promo" });
  });

  it("closes the keyboard on the last field", () => {
    expect(resolveCheckoutEnterAction({ tagName: "INPUT", type: "tel", name: "altPhone" }))
      .toEqual({ kind: "blur" });
  });

  it("leaves non-text controls alone", () => {
    expect(resolveCheckoutEnterAction({ tagName: "SELECT", type: "select-one", name: "governorate" }))
      .toEqual({ kind: "none" });
    expect(resolveCheckoutEnterAction({ tagName: "TEXTAREA", name: "notes" }))
      .toEqual({ kind: "none" });
    expect(resolveCheckoutEnterAction({ tagName: "INPUT", type: "submit", name: "" }))
      .toEqual({ kind: "none" });
    expect(resolveCheckoutEnterAction({ tagName: "INPUT", type: "checkbox", name: "" }))
      .toEqual({ kind: "none" });
  });
});
