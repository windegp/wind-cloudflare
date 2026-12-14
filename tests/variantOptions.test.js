import { expect, it } from "vitest";
import {
  extractProductColorsSizes,
  isProductVisible,
  optionIndexesFromProductOptions,
  resolveVariantOption,
} from "@/lib/variantOptions";
import { buildProductJsonLd } from "@/lib/seo-helpers";

it("reads color/size/material from real product data shapes", () => {
  const product = {
    title: "كارديجان طويل",
    price: 845,
    material: "تريكو صوف",
    options: [
      { name: "اللون", values: "بني, نبيتي, أسود" },
      { name: "المقاس", values: "One Size" },
    ],
    variants: [
      { option1Name: "اللون", option1Value: "بني", option2Name: "المقاس", option2Value: "One Size" },
    ],
  };
  expect(extractProductColorsSizes(product)).toEqual({
    colors: ["بني", "نبيتي", "أسود"],
    sizes: ["One Size"],
  });
  const jsonLd = buildProductJsonLd(product, "long-knit-cardigan", {
    availability: "https://schema.org/InStock",
  });
  // قيمة واحدة نصية: مصفوفة ألوان بتظهر في Search Console كحقل color متكرر.
  expect(jsonLd.color).toBe("بني/نبيتي/أسود");
  expect(jsonLd.size).toBe("One Size");
  expect(jsonLd.material).toBe("تريكو صوف");
});

it("falls back to variants when options are missing, in either order", () => {
  const product = {
    title: "هودي",
    price: 620,
    variants: [
      { option1Name: "Size", option1Value: "L", option2Name: "Color", option2Value: "بيج" },
      { option1Name: "Size", option1Value: "XL", option2Name: "Color", option2Value: "بيج" },
      { option1Name: "Size", option1Value: "L", option2Name: "Color", option2Value: "أسود" },
    ],
  };
  expect(extractProductColorsSizes(product)).toEqual({
    colors: ["بيج", "أسود"],
    sizes: ["L", "XL"],
  });
});

it("supports legacy options object and Firestore REST variant fields", () => {
  expect(extractProductColorsSizes({
    options: { colors: [{ name: "أبيض" }, "أسود"], sizes: ["M"] },
  })).toEqual({ colors: ["أبيض", "أسود"], sizes: ["M"] });

  const restVariant = {
    option1Name: { stringValue: "لون" },
    option1Value: { stringValue: "نبيتي" },
    option2Name: { stringValue: "مقاس" },
    option2Value: { stringValue: "One Size" },
  };
  expect(resolveVariantOption(restVariant, "color")).toBe("نبيتي");
  expect(resolveVariantOption(restVariant, "size")).toBe("One Size");
  expect(optionIndexesFromProductOptions([
    { name: { stringValue: "المقاس" } },
    { name: { stringValue: "اللون" } },
  ])).toEqual({ colorOptionIndex: 2, sizeOptionIndex: 1 });
});

it("omits color/size/material when the data does not have them", () => {
  const jsonLd = buildProductJsonLd(
    { title: "منتج بسيط", price: 300, material: "  " },
    "simple",
    { availability: "https://schema.org/InStock" },
  );
  expect(jsonLd).not.toHaveProperty("color");
  expect(jsonLd).not.toHaveProperty("size");
  expect(jsonLd).not.toHaveProperty("material");
  expect(extractProductColorsSizes({})).toEqual({ colors: [], sizes: [] });
  expect(extractProductColorsSizes(null)).toEqual({ colors: [], sizes: [] });
});

it("emits color/size once as single values and drops duplicate values", () => {
  const product = {
    title: "بلوفر",
    price: 500,
    options: [
      { name: "Color", values: "Black, black , Brown, Brown" },
      { name: "Size", values: "M, m, L" },
    ],
  };
  expect(extractProductColorsSizes(product)).toEqual({
    colors: ["Black", "Brown"],
    sizes: ["M", "L"],
  });
  const jsonLd = buildProductJsonLd(product, "pullover", {
    availability: "https://schema.org/InStock",
  });
  expect(jsonLd.color).toBe("Black/Brown");
  expect(jsonLd.size).toBe("M/L");
  // الحقل موجود مرة واحدة فقط في النص المُرسل لجوجل.
  const serialized = JSON.stringify(jsonLd);
  expect(serialized.match(/"color":/g)).toHaveLength(1);
  expect(serialized.match(/"size":/g)).toHaveLength(1);
});

it("treats only Active (or legacy missing) status as visible", () => {
  expect(isProductVisible({ status: "Active" })).toBe(true);
  expect(isProductVisible({ status: "active" })).toBe(true);
  expect(isProductVisible({})).toBe(true);
  expect(isProductVisible({ status: "Draft" })).toBe(false);
  expect(isProductVisible({ status: "Redirected" })).toBe(false);
});
