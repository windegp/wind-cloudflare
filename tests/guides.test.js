import { describe, expect, it } from "vitest";
import {
  DEFAULT_GUIDES,
  GUIDE_SLUGS,
  mergeGuide,
  mergeGuides,
  validateGuidePayload,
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
    expect(validateGuidePayload({ slug: "nope" }).error).toBe("unknown_guide_slug");
    expect(validateGuidePayload({ slug: GUIDE_SLUGS[0], title: "x" }).error).toMatch(/^missing_field:/);
    const { guide, error } = validateGuidePayload({ ...DEFAULT_GUIDES[0] });
    expect(error).toBeUndefined();
    expect(guide.slug).toBe(GUIDE_SLUGS[0]);
    expect(guide.published).toBe(true);
  });
});
