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
