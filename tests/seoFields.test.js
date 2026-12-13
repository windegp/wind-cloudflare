import { describe, expect, it } from "vitest";
import {
  buildSeoTitle,
  validateSeoFieldsPayload,
  productSeoFirestorePatch,
  collectionSeoFirestorePatch,
} from "@/lib/seoFields";

describe("buildSeoTitle — البراند مرة واحدة", () => {
  it("العنوان المخزن الشامل البراند يفضل زي ما هو", () => {
    expect(buildSeoTitle("بلوفر تريكو كابل هاي كول للمحجبات | WIND", "اسم المنتج")).toBe(
      "بلوفر تريكو كابل هاي كول للمحجبات | WIND",
    );
    expect(buildSeoTitle("تشكيلة شتوية نسائية 2026 | WIND مصر", "القسم")).toBe(
      "تشكيلة شتوية نسائية 2026 | WIND مصر",
    );
  });

  it("عنوان من غير براند يتزود عليه | WIND", () => {
    expect(buildSeoTitle("كل المنتجات", "كل المنتجات")).toBe("كل المنتجات | WIND");
  });

  it("does not treat Windbreaker as the WIND brand", () => {
    expect(buildSeoTitle("Windbreaker", "")).toBe("Windbreaker | WIND");
    expect(buildSeoTitle("Jacket (wind)", "")).toBe("Jacket (wind)");
  });

  it("خانة فاضية ترجع لاسم المنتج أو القسم مع البراند", () => {
    expect(buildSeoTitle("", "كارديجان")).toBe("كارديجان | WIND");
    expect(buildSeoTitle(null, "")).toBe("WIND");
  });
});

describe("validateSeoFieldsPayload", () => {
  const product = { id: "cable-knit-turtleneck", title: "عنوان | WIND", description: "وصف" };
  const collection = { slug: "sale", title: "تخفيضات | WIND مصر", description: "وصف", name: "تخفيضات" };

  it("حمولة سليمة تعدي وتتنضف", () => {
    const result = validateSeoFieldsPayload({ products: [product], collections: [collection] });
    expect(result.error).toBeUndefined();
    expect(result.products).toHaveLength(1);
    expect(result.collections[0].name).toBe("تخفيضات");
  });

  it("حمولة فاضية أو عنصر ناقص تترفض كلها", () => {
    expect(validateSeoFieldsPayload({}).error).toBe("empty_payload");
    expect(validateSeoFieldsPayload({ products: [{ id: "x" }] }).error).toBe("invalid_item");
  });

  it("حدود خانات الإدارة: عنوان 70 ووصف قسم 160", () => {
    expect(
      validateSeoFieldsPayload({ products: [{ ...product, title: "ع".repeat(71) }] }).error,
    ).toBe("invalid_item");
    expect(
      validateSeoFieldsPayload({ collections: [{ ...collection, description: "و".repeat(161) }] })
        .error,
    ).toBe("invalid_item");
  });
});

describe("Firestore patches — خانات SEO بس", () => {
  it("المنتج: seo.title وseo.description من غير مساس بـ seo.handle", () => {
    const patch = productSeoFirestorePatch({ title: "عنوان", description: "وصف" });
    expect(patch.fieldPaths).toEqual(["seo.title", "seo.description"]);
    expect(patch.fields.seo.mapValue.fields.title.stringValue).toBe("عنوان");
    expect(patch.fields.seo.mapValue.fields.handle).toBeUndefined();
  });

  it("القسم: seoTitle وseoDescription", () => {
    const patch = collectionSeoFirestorePatch({ title: "عنوان", description: "وصف" });
    expect(patch.fieldPaths).toEqual(["seoTitle", "seoDescription"]);
    expect(patch.fields.seoDescription.stringValue).toBe("وصف");
  });
});
