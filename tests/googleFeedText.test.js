import { describe, expect, it } from "vitest";
import {
  buildFeedDescription,
  buildFeedTitle,
  deriveGenderAge,
} from "@/lib/googleFeedText";
import { htmlToPlainText } from "@/lib/htmlToPlainText";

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

  it("preserves the real catalogue details text after the read-more toggle, but removes an actual offer", () => {
    // Same inline toggle spans and following details block as half-zipped-sweater.
    const html = '<details><summary><span class="more-text">اقرأ المزيد</span><span class="less-text">عرض أقل</span></summary>' +
      '<div>يأتي هذا الموديل بقصة مريحة مع ياقة عالية ونصف سوستة وأكمام طويلة بأساور مضلعة، وتصميم لونين أنيق يبرز تفاصيل القطعة. نعتمد على خامة الميلتون الشتوي الناعمة. عرض خاص: خصم 20%.</div></details>';
    const output = buildFeedDescription({ description: htmlToPlainText(html) });
    expect(output).toBe("يأتي هذا الموديل بقصة مريحة مع ياقة عالية ونصف سوستة وأكمام طويلة بأساور مضلعة، وتصميم لونين أنيق يبرز تفاصيل القطعة. نعتمد على خامة الميلتون الشتوي الناعمة.");
  });

  it("uses Arabic material labels in generated text and omits an unknown Latin value", () => {
    expect(buildFeedDescription({ material: "Cotton" })).toBe("الخامة: قطن.");
    expect(buildFeedDescription({ fabric: "Unknown Fibers", material: "Cotton" })).toBe("الخامة: قطن.");
    expect(buildFeedDescription({ fabric: "سمر ميلتون فاخر (Premium Summer Melton)" })).toBe("الخامة: سمر ميلتون فاخر.");
    expect(buildFeedDescription({ material: "Unknown Fibers" })).toBe("");
    expect(buildFeedTitle({ title: "بنطلون رياضي", material: "Cotton" })).toBe("WIND بنطلون رياضي - قطن");
  });

  it("differentiates variant rows by color and size", () => {
    const burgundy = buildFeedDescription({ ...base, color: "برغندي", size: "مقاس واحد" });
    const black = buildFeedDescription({ ...base, color: "أسود", size: "مقاس واحد" });
    expect(burgundy).toContain("اللون: برغندي");
    expect(black).toContain("اللون: أسود");
    expect(burgundy).not.toBe(black);
  });

  it("keeps the variant facts inside the length cap when the base copy is long", () => {
    const longCopy = `مقدمة المنتج ${'جملة وصف طويلة جدا '.repeat(70)}`;
    const red = buildFeedDescription({ description: longCopy, color: "أحمر", size: "M" });
    const blue = buildFeedDescription({ description: longCopy, color: "أزرق", size: "M" });

    expect(red.length).toBeLessThanOrEqual(1000);
    expect(red).toContain("اللون: أحمر");
    expect(red).toContain("المقاس: M");
    expect(red).not.toBe(blue);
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
