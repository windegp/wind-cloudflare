import { describe, it, expect } from "vitest";
import { PRODUCT_SEO_COPY, COLLECTION_SEO_COPY } from "../src/lib/seoCopyOverrides.js";

describe("approved SEO copy", () => {
  it("covers 20 products and 10 collections", () => {
    expect(Object.keys(PRODUCT_SEO_COPY)).toHaveLength(20);
    expect(Object.keys(COLLECTION_SEO_COPY)).toHaveLength(10);
  });
  it("every title has brand once, Arabic-first, no duplicated WIND", () => {
    for (const v of [...Object.values(PRODUCT_SEO_COPY), ...Object.values(COLLECTION_SEO_COPY)]) {
      expect(v.title).toContain("WIND");
      expect(v.title).not.toMatch(/WIND.*WIND/);
      expect(v.title).toMatch(/^[\u0600-\u06FF]/);
    }
  });
  it("metas carry trust cue, no prices, no free-shipping claim, dialect keywords", () => {
    for (const v of [...Object.values(PRODUCT_SEO_COPY), ...Object.values(COLLECTION_SEO_COPY)]) {
      expect(v.description).toContain("دفع عند الاستلام");
      expect(v.description).toContain("معاينة عند الاستلام");
      expect(v.description).toContain("استرجاع 14 يوم");
      expect(v.description).not.toMatch(/ج\.م|جنيه|شحن مجاني/);
      expect(v.title + v.description).not.toContain("ياقة عالية");
      expect(v.title + v.description).not.toContain("نصف سوستة");
    }
  });
});
