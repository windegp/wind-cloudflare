import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CHECKOUT_FIELD_MESSAGES,
  focusCheckoutField,
  getCheckoutFieldErrors,
} from "../src/lib/checkoutFieldErrors";

const read = (rel) => readFileSync(resolve(__dirname, rel), "utf8");
const pageSource = read("../src/app/checkout/page.js");
const full = { email: "a@b.co", firstName: "منى", address: "شارع 1", city: "سموحة", governorate: "الإسكندرية", phone: "01012345678" };

describe("getCheckoutFieldErrors", () => {
  it("passes a complete form", () => {
    expect(getCheckoutFieldErrors(full)).toEqual({ errors: {}, first: null });
  });

  it("reports the first missing field in page order", () => {
    const result = getCheckoutFieldErrors({ ...full, address: "", phone: "010" });
    expect(result.first).toBe("address");
    expect(result.errors).toEqual({ address: true, phone: true });
    expect(getCheckoutFieldErrors({ ...full, governorate: "" })).toEqual({ errors: { governorate: true }, first: "governorate" });
    expect(getCheckoutFieldErrors({}).first).toBe("email");
    expect(getCheckoutFieldErrors({ ...full, firstName: "  " }).first).toBe("firstName");
    expect(getCheckoutFieldErrors({ ...full, city: "" }).first).toBe("city");
  });

  it("keeps the 11 character phone rule and has a short Arabic message per field", () => {
    expect(getCheckoutFieldErrors({ ...full, phone: "0101234567" }).errors.phone).toBe(true);
    for (const field of ["email", "firstName", "address", "city", "governorate", "phone"]) {
      expect(CHECKOUT_FIELD_MESSAGES[field]).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

describe("focusCheckoutField", () => {
  it("scrolls smoothly to the field and focuses it without a second jump", () => {
    const el = { scrollIntoView: vi.fn(), focus: vi.fn() };
    const form = { elements: { namedItem: (name) => (name === "phone" ? el : null) } };
    expect(focusCheckoutField(form, "phone")).toBe(true);
    expect(el.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(el.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(focusCheckoutField(form, "nope")).toBe(false);
  });
});

describe("checkout page wiring", () => {
  it("uses the field-level errors instead of scrolling to the top with a generic line", () => {
    expect(pageSource).not.toContain("if (!validate()) return window.scrollTo(0, 0);");
    expect(pageSource).not.toContain("يرجى تعبئة جميع الحقول المطلوبة");
    expect(pageSource).toContain("focusCheckoutField(formRef.current, first)");
    expect(pageSource).toContain("<FieldError");
  });

  it("clears an error as soon as the customer types", () => {
    expect(pageSource).toContain("if (errors[name]) setErrors({ ...errors, [name]: false });");
  });

  it("sets standard autocomplete tokens and keeps the area field off", () => {
    for (const token of ["email", "given-name", "family-name", "address-line1", "tel", "postal-code"]) {
      expect(pageSource).toContain(`autoComplete="${token}"`);
    }
    expect(pageSource).toMatch(/name="city"[\s\S]{0,200}areaSearch\.inputProps/);
    expect(pageSource).not.toMatch(/name="city"[^>]*autoComplete=/);
    const area = read("../src/components/checkout/AreaSuggestions.jsx");
    expect(area).toContain('autoComplete: "off"');
  });
});
