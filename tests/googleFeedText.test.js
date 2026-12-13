import { describe, expect, it } from "vitest";
import {
  buildFeedDescription,
  buildFeedTitle,
  deriveGenderAge,
} from "@/lib/googleFeedText";

describe("buildFeedTitle", () => {
  it("builds WIND + SEO title + color + size without duplicating brand", () => {
    expect(
      buildFeedTitle({
        seoTitle: "بلوفر تريكو كابل هاي كول للمحجبات | WIND",
        title: "بلوفر كابل",
        material: "تريكو",
        color: "برغندي",
        size: "مقاس واحد",
      })
    ).toBe("WIND بلوفر تريكو كابل هاي كول للمحجبات - برغندي - مقاس واحد");
  });

  it("adds material and fit only when missing from the title", () => {
    expect(
      buildFeedTitle({ title: "هودي شتوي", material: "ميلتون", fit: "أوفر سايز" })
    ).toBe("WIND هودي شتوي - ميلتون - أوفر سايز");
  });

  it("removes promotional SEO title clauses and falls back to the plain title when needed", () => {
    expect(buildFeedTitle({ seoTitle: "هودي بغطاء رأس | خصم 20% | شحن مجاني", title: "هودي" })).toBe("WIND هودي بغطاء رأس");
    expect(buildFeedTitle({ seoTitle: "خصم 20% وشحن مجاني", title: "هودي" })).toBe("WIND هودي");
    expect(buildFeedTitle({ seoTitle: "شحن مجاني", title: "هودي - 250 جنيه" })).toBe("WIND هودي");
    expect(buildFeedTitle({ seoTitle: "شحن مجاني", title: "خصم 20%" })).toBe("");
  });

  it.each(["S", "M", "L"])("keeps %s only once when already present as a title token", (size) => {
    expect(buildFeedTitle({ title: `هودي (${size})`, size: size.toLowerCase() })).toBe(`WIND هودي (${size})`);
  });

  it("does not mistake a letter inside a word or another size for the size token", () => {
    expect(buildFeedTitle({ title: "هودي XL", size: "L" })).toBe("WIND هودي XL - L");
    expect(buildFeedTitle({ title: "Classic hoodie", size: "S" })).toBe("WIND Classic hoodie - S");
  });

  it("caps titles at Google's 150 character limit", () => {
    const title = buildFeedTitle({ title: "بلوفر ".repeat(60) });
    expect(title.length).toBeLessThanOrEqual(150);
  });
});

describe("buildFeedDescription", () => {
  const base = {
    seoDescription:
      "بلوفر تريكو صوف ثقيل بنقشة ضفائر وهاي كول وطول ساتر. دفع عند الاستلام ومعاينة عند الاستلام واسترجاع 14 يوم.",
    description: "خامة دافئة للشتاء. خصم 40% على القطعة الثانية وشحن مجاني.",
    material: "صوف",
    fit: "قصة واسعة",
  };

  it("keeps factual copy and strips payment, returns, offer and shipping claims", () => {
    const description = buildFeedDescription({ ...base, color: "برغندي", size: "مقاس واحد" });
    expect(description).toContain("بلوفر تريكو صوف ثقيل");
    expect(description).toContain("خامة دافئة للشتاء");
    expect(description).not.toContain("دفع عند الاستلام");
    expect(description).not.toContain("استرجاع");
    expect(description).not.toContain("خصم");
    expect(description).not.toContain("شحن");
    expect(description).not.toContain("%");
  });

  it("differentiates variant rows by color and size", () => {
    const burgundy = buildFeedDescription({ ...base, color: "برغندي", size: "مقاس واحد" });
    const black = buildFeedDescription({ ...base, color: "أسود", size: "مقاس واحد" });
    expect(burgundy).toContain("اللون: برغندي");
    expect(black).toContain("اللون: أسود");
    expect(burgundy).not.toBe(black);
  });

  it("lists available colors and sizes on non-variant rows", () => {
    const description = buildFeedDescription({
      ...base,
      colors: ["برغندي", "أسود"],
      sizes: ["M", "L"],
    });
    expect(description).toContain("الألوان المتاحة: برغندي، أسود");
    expect(description).toContain("المقاسات المتاحة: M، L");
  });

  it("adds material and fit facts when the copy does not state them", () => {
    const description = buildFeedDescription({
      seoDescription: "هودي بغطاء رأس وجيب أمامي.",
      material: "ميلتون",
      fit: "أوفر سايز",
    });
    expect(description).toContain("الخامة: ميلتون");
    expect(description).toContain("القصة: أوفر سايز");
  });
});

describe("deriveGenderAge", () => {
  it("normalizes explicit admin fields", () => {
    expect(deriveGenderAge({ gender: "نسائي", ageGroup: "adult" })).toEqual({
      gender: "female",
      ageGroup: "adult",
    });
  });

  it("derives from unambiguous collection signals only", () => {
    expect(deriveGenderAge({ categories: ["womens-cardigans"] })).toEqual({
      gender: "female",
      ageGroup: "adult",
    });
    expect(deriveGenderAge({ categories: ["mens-tshirts"] })).toEqual({
      gender: "male",
      ageGroup: "adult",
    });
    expect(deriveGenderAge({ categories: ["knitwear"] })).toEqual({
      gender: "",
      ageGroup: "",
    });
  });
});
