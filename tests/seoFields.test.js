import { describe, expect, it } from "vitest";
import {
  buildSeoTitle,
  COLLECTION_TITLE_FALLBACKS,
  collectionSeoTitle,
  collectionDisplayName,
  validateSeoFieldsPayload,
  productSeoFirestorePatch,
  collectionSeoFirestorePatch,
  collectionContentFirestorePatch,
  collectionUpsertFirestorePatch,
  newCollectionFirestoreFields,
  mergeProductCategories,
  mergeProductCategorySlugs,
  mergeDocumentWrites,
  requiredSeoPermissions,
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


describe("توسيع الكتابة من السيرفر — محتوى وإنشاء قسم وتعيين منتجات", () => {
  it("محتوى القسم السفلي يعدي في الحمولة ويتكتب في bottomDescription", () => {
    const result = validateSeoFieldsPayload({
      collections: [{ slug: "sale", title: "العروض | WIND", description: "وصف", bottomDescription: "## عروض" }],
    });
    expect(result.error).toBeUndefined();
    const patch = collectionContentFirestorePatch(result.collections[0]);
    expect(patch.fieldPaths).toContain("bottomDescription");
    expect(patch.fields.bottomDescription.stringValue).toBe("## عروض");
  });

  it("محتوى أطول من الحد يرفض الحمولة كلها", () => {
    expect(
      validateSeoFieldsPayload({
        collections: [{ slug: "sale", title: "t", description: "d", bottomDescription: "x".repeat(10001) }],
      }).error,
    ).toBe("invalid_item");
  });

  it("إنشاء قسم sale بمنتجات: حمولة سليمة وحقول بنفس شكل الإدارة", () => {
    const result = validateSeoFieldsPayload({
      collectionUpserts: [{ slug: "sale", name: "العروض", title: "العروض | WIND", productIds: ["a", "b"] }],
    });
    expect(result.error).toBeUndefined();
    const fields = newCollectionFirestoreFields(result.collectionUpserts[0], "2026-12-14T00:00:00.000Z");
    expect(fields.slug.stringValue).toBe("sale");
    expect(fields.name.stringValue).toBe("العروض");
    expect(fields.productCount.integerValue).toBe("2");
  });

  it("slug غير صالح أو منتج مكرر يترفض", () => {
    expect(validateSeoFieldsPayload({ collectionUpserts: [{ slug: "Sale Now", name: "x" }] }).error).toBe("invalid_item");
    expect(
      validateSeoFieldsPayload({ collectionUpserts: [{ slug: "sale", name: "x", productIds: ["a", "a"] }] }).error,
    ).toBe("invalid_item");
  });

  it("تحديث قسم موجود لا يكتب slug ولا يمس حقول غائبة", () => {
    const patch = collectionUpsertFirestorePatch(
      { slug: "sale", bottomDescription: "محتوى", productIds: [] },
      "2026-12-14T00:00:00.000Z",
    );
    expect(patch.fieldPaths).toEqual(["bottomDescription", "updatedAt"]);
    expect(patch.fields.slug).toBeUndefined();
    expect(patch.fields.name).toBeUndefined();
  });

  it("تعيين منتج لقسم يضيف slug من غير حذف تصنيفات تانية، ومكرر = لا كتابة", () => {
    expect(mergeProductCategories(["women-sale", "/women-sale"], "sale")).toEqual([
      "women-sale", "/women-sale", "sale", "/sale",
    ]);
    expect(mergeProductCategories(["sale", "/sale", "x"], "sale")).toBeNull();
    expect(mergeProductCategories(undefined, "sale")).toEqual(["sale", "/sale"]);
  });

  it("الصلاحيات: تعيين منتجات يحتاج products.edit وإنشاء قسم يحتاج collections.edit", () => {
    expect(requiredSeoPermissions({ collectionUpserts: [{ slug: "sale", productIds: ["a"] }] })).toEqual([
      "products.edit", "collections.edit",
    ]);
    expect(requiredSeoPermissions({ collections: [{ slug: "sale" }] })).toEqual(["collections.edit"]);
    expect(requiredSeoPermissions({ products: [{ id: "a" }] })).toEqual(["products.edit"]);
  });
});

describe("mergeDocumentWrites — كتابة واحدة لكل مستند في نفس الطلب", () => {
  const doc = { name: "projects/p/databases/(default)/documents/products/p1", updateTime: "t1" };
  const otherDoc = { name: "projects/p/databases/(default)/documents/products/p2", updateTime: "t1" };
  const seoPatch = {
    fieldPaths: ["seo.title", "seo.description"],
    fields: {
      seo: {
        mapValue: {
          fields: { title: { stringValue: "أ" }, description: { stringValue: "ب" } },
        },
      },
    },
  };
  const categoriesPatch = (slug) => ({
    fieldPaths: ["categories"],
    fields: { categories: { arrayValue: { values: [{ stringValue: slug }] } } },
  });

  it("كتابتين على نفس المستند بيبقوا كتابة واحدة بمسارات الحقول المتجمعة", () => {
    const { writes } = mergeDocumentWrites([
      { doc, patch: seoPatch },
      { doc, patch: categoriesPatch("sale") },
    ]);
    expect(writes).toHaveLength(1);
    expect(writes[0].fieldPaths).toEqual(["seo.title", "seo.description", "categories"]);
    expect(Object.keys(writes[0].fields)).toEqual(["seo", "categories"]);
  });

  it("مستندين مختلفين بيفضلوا كتابتين", () => {
    const { writes } = mergeDocumentWrites([
      { doc, patch: seoPatch },
      { doc: otherDoc, patch: categoriesPatch("sale") },
    ]);
    expect(writes).toHaveLength(2);
  });

  it("نفس المسار بقيمتين مختلفتين بيتحسب تعارض مش كتابة مكررة", () => {
    const { error } = mergeDocumentWrites([
      { doc, patch: categoriesPatch("sale") },
      { doc, patch: categoriesPatch("women-sale") },
    ]);
    expect(error).toBe("conflicting_write");
  });

  it("نفس المسار بنفس القيمة بيتحسب مرة واحدة", () => {
    const { writes } = mergeDocumentWrites([
      { doc, patch: categoriesPatch("sale") },
      { doc, patch: categoriesPatch("sale") },
    ]);
    expect(writes).toHaveLength(1);
    expect(writes[0].fieldPaths).toEqual(["categories"]);
  });
});

describe("mergeProductCategorySlugs — أكتر من قسم في طلب واحد", () => {
  it("بيضيف كل الأقسام مرة واحدة من غير مسح التصنيفات الموجودة", () => {
    expect(mergeProductCategorySlugs(["women-sale"], ["sale", "women-sale"])).toEqual([
      "women-sale", "sale", "/sale", "/women-sale",
    ]);
    expect(mergeProductCategorySlugs([], ["sale", "women-sale"])).toEqual([
      "sale", "/sale", "women-sale", "/women-sale",
    ]);
  });

  it("منتج مربوط بكل الأقسام أصلاً = لا كتابة", () => {
    expect(mergeProductCategorySlugs(["sale", "/sale", "women-sale", "/women-sale"], ["sale", "women-sale"])).toBeNull();
    expect(mergeProductCategorySlugs(undefined, [])).toBeNull();
  });
});

describe("عناوين الأقسام الستة المعتمدة", () => {
  const approved = {
    dress: "فساتين نسائية | WIND",
    hoodie: "هوديز نسائية | WIND",
    jacket: "جاكيتات نسائية | WIND",
    sets: "أطقم نسائية | WIND",
    shawl: "شالات نسائية | WIND",
    general: "كل المنتجات | WIND",
  };

  it("gives each of the six slugs its approved Arabic title even while the stored name is English", () => {
    expect(Object.keys(COLLECTION_TITLE_FALLBACKS).sort()).toEqual(Object.keys(approved).sort());
    for (const [slug, expected] of Object.entries(approved)) {
      expect(collectionSeoTitle({ slug, seoTitle: "", name: slug })).toBe(expected);
      expect(collectionSeoTitle({ slug, seoTitle: "  ", name: "Hoodie" })).toBe(expected);
      expect(collectionSeoTitle({ slug, name: "Hoodie" })).toBe(expected);
    }
  });

  it("keeps an admin seoTitle ahead of the approved fallback", () => {
    expect(collectionSeoTitle({ slug: "hoodie", seoTitle: "هوديز نسائية طويلة | WIND", name: "Hoodie" }))
      .toBe("هوديز نسائية طويلة | WIND");
    expect(collectionSeoTitle({ slug: "hoodie", seoTitle: "هوديز شتوية", name: "Hoodie" }))
      .toBe("هوديز شتوية | WIND");
  });

  it("leaves every other collection slug on the stored name or the slug fallback", () => {
    expect(collectionSeoTitle({ slug: "womens-shawls", seoTitle: "", name: "شالات نسائية" }))
      .toBe("شالات نسائية | WIND");
    expect(collectionSeoTitle({ slug: "bolero", seoTitle: "", name: "Bolero" })).toBe("Bolero | WIND");
    expect(collectionSeoTitle({ slug: "dresses", seoTitle: "", name: "" })).toBe("WIND");
    expect(collectionSeoTitle({ slug: "DRESS", seoTitle: "", name: "dress" })).toBe("فساتين نسائية | WIND");
  });
});

describe("الاسم المعروض للقسم", () => {
  it("puts an admin seoTitle first, then the approved Arabic name, then the stored name", () => {
    expect(collectionDisplayName({ slug: "shawl", seoTitle: "شالات صيفية", name: "Shawl" })).toBe("شالات صيفية");
    expect(collectionDisplayName({ slug: "shawl", seoTitle: "  ", name: "Shawl" })).toBe("شالات نسائية");
    expect(collectionDisplayName({ slug: "knitwear", seoTitle: "", name: "Knitwear" })).toBe("Knitwear");
    expect(collectionDisplayName({ slug: "knitwear", name: "Knitwear" })).toBe("Knitwear");
    expect(collectionDisplayName({ slug: "unknown", seoTitle: "", name: "" })).toBe("");
  });
});
