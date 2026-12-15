import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bannerImageAlt,
  collectionImageAlt,
  colorSwatchAlt,
  productImageAlt,
  displayedProductImageAlt,
} from "../src/lib/imageAlt.js";

describe("productImageAlt", () => {
  it("uses the Arabic product title as the base description", () => {
    expect(productImageAlt({ title: "بلوفر هاي كول تريكو" })).toBe(
      "بلوفر هاي كول تريكو"
    );
  });

  it("adds the real material when it is not already in the title", () => {
    expect(
      productImageAlt({ title: "كارديجان طويل", material: "تريكو صوف" })
    ).toBe("كارديجان طويل – تريكو صوف");
  });

  it("does not repeat material or color already present in the title", () => {
    expect(
      productImageAlt(
        { title: "هودي ميلتون وردي", material: "ميلتون" },
        { color: "وردي" }
      )
    ).toBe("هودي ميلتون وردي");
  });

  it("adds the displayed color so variant images differ", () => {
    expect(
      productImageAlt({ title: "بلوفر هاي كول" }, { color: "برغندي" })
    ).toBe("بلوفر هاي كول – لون برغندي");
  });

  it("numbers later gallery views when no color is known", () => {
    expect(
      productImageAlt({ title: "إسدال صلاة فسكوز" }, { index: 2, total: 5 })
    ).toBe("إسدال صلاة فسكوز – صورة 3");
    expect(
      productImageAlt({ title: "إسدال صلاة فسكوز" }, { index: 0, total: 5 })
    ).toBe("إسدال صلاة فسكوز");
  });

  it("falls back honestly when the product has no title", () => {
    expect(productImageAlt({})).toBe("منتج WIND");
    expect(productImageAlt(null, { color: "أسود" })).toBe(
      "منتج WIND بلون أسود"
    );
  });

  it("caps very long alt text", () => {
    const alt = productImageAlt({ title: "بلوفر ".repeat(40) });
    expect(alt.length).toBeLessThanOrEqual(125);
  });
});

describe("collectionImageAlt", () => {
  it("describes a collection image in Arabic", () => {
    expect(collectionImageAlt("تخفيضات")).toBe("تشكيلة تخفيضات من WIND");
  });

  it("does not duplicate تشكيلة or WIND", () => {
    expect(collectionImageAlt("تشكيلة الشتاء")).toBe("تشكيلة الشتاء");
    expect(collectionImageAlt("")).toBe("تشكيلة WIND");
  });
});

describe("bannerImageAlt and colorSwatchAlt", () => {
  it("uses an Arabic fallback instead of English generic text", () => {
    expect(bannerImageAlt("")).toBe("تشكيلة WIND");
    expect(bannerImageAlt("وصل حديثاً")).toBe("وصل حديثاً");
  });

  it("describes color swatches with product and color", () => {
    expect(colorSwatchAlt("بيج", { title: "بلوفر هاي كول" })).toBe(
      "بلوفر هاي كول – لون بيج"
    );
    expect(colorSwatchAlt("بيج")).toBe("لون بيج");
  });
});


describe("displayedProductImageAlt", () => {
  const product = { title: "كارديجان", colorSwatches: { أزرق: "/images/blue.webp", أحمر: "#fa0000" } };
  it("names a selected color only when its mapped photo is displayed", () => {
    expect(displayedProductImageAlt(product, { selectedColor: "أزرق", image: "/images/blue.webp" })).toBe("كارديجان – لون أزرق");
    expect(displayedProductImageAlt(product, { selectedColor: "أزرق", image: "/images/side.webp", index: 1, total: 3 })).toBe("كارديجان – صورة 2");
    expect(displayedProductImageAlt(product, { selectedColor: "أحمر", image: "/images/front.webp" })).toBe("كارديجان");
  });
});


describe("catalog color names in Arabic alt text", () => {
  const product = { title: "بوليرو كلاسيك طويل", colorSwatches: { purple: "/purple.jpg", hS: "/unknown.jpg" } };
  it("localizes an exact matching raw catalog swatch without affecting the match", () => {
    expect(displayedProductImageAlt(product, { image: "/purple.jpg", selectedColor: "purple" })).toBe("بوليرو كلاسيك طويل – لون بنفسجي");
    expect(displayedProductImageAlt(product, { image: "/unknown.jpg", selectedColor: "hS", index: 1, total: 3 })).toBe("بوليرو كلاسيك طويل – صورة 2");
  });
  it.each([["Gray", "رمادي"], ["grey", "رمادي"], ["clear", "أبيض"], ["baby-blue", "أزرق فاتح"], ["White/Navy", "أبيض وأزرق بحري"], ["نبيتي", "عنابي"], ["أخضر فستقي", "أخضر فستقي"]])("renders %s as %s", (input, expected) => {
    expect(colorSwatchAlt(input, product)).toBe(`بوليرو كلاسيك طويل – لون ${expected}`);
  });
  it.each(["clear-1", "hS", "patterned", "أزرق blue"])("drops unknown or non-color labels: %s", (color) => {
    expect(colorSwatchAlt(color, product)).toBe(product.title);
    expect(productImageAlt(product, { color })).toBe(product.title);
  });
});

describe("Arabic label matching without unicode property escapes", () => {
  const product = { title: "بوليرو كلاسيك طويل" };

  // package.json declares chrome >= 60 / firefox >= 60, where \p{...} is a
  // SyntaxError, and imageAlt ships to the client. Keep it out of this module.
  it("uses no \\p{...} escapes in the client-shipped imageAlt module", () => {
    const source = readFileSync(new URL("../src/lib/imageAlt.js", import.meta.url), "utf8");
    expect(source).not.toContain("\\p{");
  });

  it.each([
    ["أخضر فستقي", "أخضر فستقي"],
    ["أَزْرَق", "أَزْرَق"], // Arabic diacritics stay part of the label
    ["أزرق ٢", "أزرق ٢"], // Arabic-Indic digits
  ])("keeps the wholly Arabic label %s", (input, expected) => {
    expect(colorSwatchAlt(input, product)).toBe(`بوليرو كلاسيك طويل – لون ${expected}`);
  });

  it.each([
    "أزرق blue", // mixed Latin
    "أزرق-blue", // hyphenated mixed label
    "ـأزرق", // tatweel, excluded by the old regex too
    "أزرق، فاتح", // Arabic comma, excluded by the old regex too
    "ًٌ", // diacritics alone are not a label
    "123", // Western digits alone
  ])("drops the non-Arabic-only label %s", (input) => {
    expect(colorSwatchAlt(input, product)).toBe(product.title);
    expect(productImageAlt(product, { color: input })).toBe(product.title);
  });
});
