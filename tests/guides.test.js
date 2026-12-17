import { describe, expect, it } from "vitest";
import {
  DEFAULT_GUIDES,
  DEFAULT_GUIDES_SECTION,
  GUIDE_SLUGS,
  mergeGuide,
  mergeGuides,
  mergeGuidesSection,
  guideSlugOwner,
  deletedGuides,
  validateGuidePayload,
  validateGuidesSectionPayload,
} from "../src/lib/guides.js";
import { COLLECTION_GUIDE_LINKS } from "../src/lib/guidesLinks.js";
import { parseCollectionContent } from "../src/lib/collectionContent.js";

describe("buying guides defaults", () => {
  it("ships the three approved guides, published, with SEO fields", () => {
    expect(GUIDE_SLUGS).toEqual([
      "choosing-size-by-weight",
      "melton-vs-knit-vs-jokh",
      "choosing-a-long-bolero",
    ]);
    for (const guide of DEFAULT_GUIDES) {
      expect(guide.published).toBe(true);
      expect(guide.title.length).toBeGreaterThan(5);
      expect(guide.seoTitle).toContain("WIND");
      expect(guide.seoDescription.length).toBeGreaterThan(40);
      expect(guide.body.length).toBeGreaterThan(1500);
    }
  });

  it("contains no prices, offers, or editorial notes", () => {
    for (const guide of DEFAULT_GUIDES) {
      const text = `${guide.title} ${guide.seoDescription} ${guide.body}`;
      expect(text).not.toMatch(/جنيه|EGP|خصم|عرض خاص|نقاط تحتاج إلى تأكيد|سوستة/);
    }
  });

  it("keeps the confirmed one-size weight ranges and returns note", () => {
    const sizing = DEFAULT_GUIDES[0];
    expect(sizing.body).toContain("من 60 إلى 85");
    expect(sizing.body).toContain("من 60 إلى 95");
    expect(sizing.body).toContain("أربعة عشر يومًا");
    expect(sizing.body).toContain("زر واتساب");
  });

  it("parses into headings, paragraphs and safe internal links", () => {
    for (const guide of DEFAULT_GUIDES) {
      const blocks = parseCollectionContent(guide.body);
      expect(blocks.some((b) => b.type === "heading" && b.level === 2)).toBe(true);
      expect(blocks.some((b) => b.type === "paragraph")).toBe(true);
      const links = blocks.flatMap((b) =>
        b.type === "list"
          ? b.items.flat()
          : b.segments || [],
      ).filter((s) => s.type === "link");
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.href.startsWith("/")).toBe(true);
    }
  });

  it("carries a real publication date and a real image for Article JSON-LD", () => {
    for (const guide of DEFAULT_GUIDES) {
      expect(guide.publishedAt).toBe("2026-12-15");
      expect(guide.image.startsWith("https://media.windeg.com/products/")).toBe(true);
    }
  });

  it("keeps the guide bodies out of every client component", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
      );
    const offenders = walk("src")
      .filter((file) => /\.js$/.test(file))
      .filter((file) => /^["']use client["']/.test(readFileSync(file, "utf8")))
      .filter((file) => /from ["'][^"']*lib\/guides["']/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("links bolero and knitwear collections to their guides", () => {
    expect(COLLECTION_GUIDE_LINKS.bolero.slug).toBe("choosing-a-long-bolero");
    expect(COLLECTION_GUIDE_LINKS.knitwear.slug).toBe("melton-vs-knit-vs-jokh");
  });
});

describe("guide merge and validation", () => {
  it("stored admin edits override defaults; empty fields do not erase", () => {
    const merged = mergeGuide(DEFAULT_GUIDES[0], {
      title: "عنوان معدّل",
      body: "   ",
      published: false,
    });
    expect(merged.title).toBe("عنوان معدّل");
    expect(merged.body).toBe(DEFAULT_GUIDES[0].body);
    expect(merged.published).toBe(false);
  });

  it("mergeGuides returns defaults when nothing is stored", () => {
    expect(mergeGuides()).toHaveLength(3);
    expect(mergeGuides({})[1].slug).toBe("melton-vs-knit-vs-jokh");
  });

  it("rejects unknown slugs and missing fields, accepts a full payload", () => {
    expect(validateGuidePayload({ slug: "Bad Slug!" }).error).toBe("invalid_slug");
    expect(validateGuidePayload({ slug: GUIDE_SLUGS[0], title: "x" }).error).toMatch(/^missing_field:/);
    const { guide, error } = validateGuidePayload({ ...DEFAULT_GUIDES[0] });
    expect(error).toBeUndefined();
    expect(guide.slug).toBe(GUIDE_SLUGS[0]);
    expect(guide.published).toBe(true);
  });

  it("section title/subtitle default to the approved wording and merge edits", () => {
    expect(DEFAULT_GUIDES_SECTION).toEqual({
      title: "دليل الشراء",
      subtitle: "موضوعات قد تساعدك",
    });
    expect(mergeGuidesSection({ title: "عنوان جديد" }).subtitle).toBe("موضوعات قد تساعدك");
    expect(validateGuidesSectionPayload({ title: "دليل الشراء", subtitle: "" }).section.subtitle).toBe("");
    expect(validateGuidesSectionPayload({ subtitle: "x" }).error).toBe("missing_field:title");
  });

  it("admin can add a topic and delete a seeded one", () => {
    const merged = mergeGuides({
      "choosing-size-by-weight": { deleted: true },
      "new-topic": { title: "موضوع جديد", body: "نص", published: true },
      _section: { title: "دليل الشراء" },
    });
    expect(merged.map((g) => g.slug)).not.toContain("choosing-size-by-weight");
    expect(merged.map((g) => g.slug)).toContain("new-topic");
    expect(merged).toHaveLength(3);
  });

  it("one card image serves phone and desktop; separate images win", () => {
    const one = validateGuidePayload({
      ...DEFAULT_GUIDES[0],
      imageMobile: "https://media.windeg.com/products/a.jpg",
      imageDesktop: "",
    }).guide;
    expect(one.imageDesktop).toBe("https://media.windeg.com/products/a.jpg");
    const merged = mergeGuide(DEFAULT_GUIDES[0], {
      imageMobile: "https://media.windeg.com/products/m.jpg",
      imageDesktop: "https://media.windeg.com/products/d.jpg",
    });
    expect(merged.imageMobile).toContain("/m.jpg");
    expect(merged.imageDesktop).toContain("/d.jpg");
    expect(
      validateGuidePayload({ ...DEFAULT_GUIDES[0], imageMobile: "javascript:alert(1)" }).error,
    ).toBe("invalid_image:imageMobile");
  });

  it("approved card images are the product photos Islam picked", () => {
    expect(DEFAULT_GUIDES[0].imageMobile).toContain("womens-turtleneck-pullover-img-20");
    expect(DEFAULT_GUIDES[1].imageMobile).toContain("eac9315b-eeec-4d62-9f3e-851d9e719166");
    expect(DEFAULT_GUIDES[2].imageMobile).toContain("classic-long-bolero-img-0");
  });
  it("rejects a topic saved without any image", () => {
    const { error } = validateGuidePayload({
      ...DEFAULT_GUIDES[0],
      imageMobile: "",
      imageDesktop: "",
      image: "",
    });
    expect(error).toBe("missing_image");
  });

  it("lists deleted topics for restore, marking the built-in ones", () => {
    const deleted = deletedGuides({
      "melton-vs-knit-vs-jokh": { deleted: true },
      "added-topic": { deleted: true, title: "موضوع مضاف" },
      "choosing-a-long-bolero": { deleted: false },
    });
    expect(deleted).toEqual([
      { slug: "melton-vs-knit-vs-jokh", title: "الفرق بين الميلتون والتريكو والجوخ", builtin: true },
      { slug: "added-topic", title: "موضوع مضاف", builtin: false },
    ]);
  });
  it("a topic keeps its title and body through delete and restore", () => {
    const stored = {
      title: "موضوع من عندي",
      body: "نص الموضوع الكامل",
      imageDesktop: "https://media.windeg.com/products/x.jpg",
      deleted: true,
    };
    expect(mergeGuides({ "my-topic": stored }).map((g) => g.slug)).not.toContain("my-topic");

    const restored = mergeGuides({ "my-topic": { ...stored, deleted: false } });
    const back = restored.find((g) => g.slug === "my-topic");
    expect(back.title).toBe("موضوع من عندي");
    expect(back.body).toBe("نص الموضوع الكامل");
    expect(restored.map((g) => g.slug)).toContain("my-topic");
    expect(deletedGuides({ "my-topic": stored })).toContainEqual({
      slug: "my-topic",
      title: "موضوع من عندي",
      builtin: false,
    });
  });

  it("a built-in topic keeps the admin edits through delete and restore", () => {
    const stored = { title: "عنوان معدّل", deleted: true };
    expect(mergeGuides({ "choosing-a-long-bolero": stored }).map((g) => g.slug)).not.toContain(
      "choosing-a-long-bolero",
    );
    const back = mergeGuides({ "choosing-a-long-bolero": { ...stored, deleted: false } }).find(
      (g) => g.slug === "choosing-a-long-bolero",
    );
    expect(back.title).toBe("عنوان معدّل");
  });
});

describe("guide image position", () => {
  const basePayload = () => ({
    slug: "new-guide",
    title: "موضوع جديد",
    seoTitle: "موضوع جديد | WIND",
    seoDescription: "وصف تعريفي للموضوع الجديد في دليل الشراء من WIND Shopping.",
    excerpt: "وصف مختصر للموضوع الجديد.",
    body: "نص الموضوع الجديد.",
    imageMobile: "https://media.windeg.com/products/example.jpg",
  });

  it("defaults current guides to 20% (shifted down a little)", () => {
    for (const guide of DEFAULT_GUIDES) {
      expect(guide.imagePositionY).toBe(20);
      expect(mergeGuide(guide, null).imagePositionY).toBe(20);
      expect(mergeGuide(guide, {}).imagePositionY).toBe(20);
    }
  });

  it("stored value wins over the default, invalid stored value falls back", () => {
    const guide = DEFAULT_GUIDES[0];
    expect(mergeGuide(guide, { imagePositionY: 65 }).imagePositionY).toBe(65);
    expect(mergeGuide(guide, { imagePositionY: 0 }).imagePositionY).toBe(0);
    expect(mergeGuide(guide, { imagePositionY: 150 }).imagePositionY).toBe(20);
    expect(mergeGuide(guide, { imagePositionY: "abc" }).imagePositionY).toBe(20);
  });

  it("validates the payload range 0-100 and defaults when omitted", () => {
    expect(validateGuidePayload(basePayload()).guide.imagePositionY).toBe(20);
    expect(
      validateGuidePayload({ ...basePayload(), imagePositionY: 80 }).guide
        .imagePositionY,
    ).toBe(80);
    expect(
      validateGuidePayload({ ...basePayload(), imagePositionY: -1 }).error,
    ).toBe("invalid_image_position");
    expect(
      validateGuidePayload({ ...basePayload(), imagePositionY: 101 }).error,
    ).toBe("invalid_image_position");
    expect(
      validateGuidePayload({ ...basePayload(), imagePositionY: "50" }).error,
    ).toBe("invalid_image_position");
  });
});

describe("guideSlugOwner", () => {
  it("names who owns a slug so save-guide can refuse to overwrite", () => {
    const builtin = GUIDE_SLUGS[0];
    const stored = {
      [builtin]: { title: "عنوان معدّل" },
      "added-topic": { title: "موضوع مضاف" },
      "deleted-topic": { title: "محذوف", deleted: true },
    };
    expect(guideSlugOwner(stored, builtin)).toBe("builtin");
    expect(guideSlugOwner(stored, "added-topic")).toBe("topic");
    expect(guideSlugOwner(stored, "deleted-topic")).toBe("deleted");
    expect(guideSlugOwner(stored, "brand-new-topic")).toBe(null);
    // موضوع أساسي لسه من غير أي تعديل محفوظ: البذرة نفسها بتملك الرابط
    expect(guideSlugOwner({}, builtin)).toBe("builtin");
    expect(guideSlugOwner({}, "")).toBe(null);
  });
});
