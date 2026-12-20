import { expect, it } from "vitest";
import { encodePathSegment, NOINDEX_VIRTUAL_COLLECTIONS } from "@/lib/storefrontPaths";

it("encodes apostrophes exactly the way the sitemap does", () => {
  expect(encodePathSegment("women's-winter-collection")).toBe("women%27s-winter-collection");
  expect(encodePathSegment("knitwear")).toBe("knitwear");
});

it("lists the four noindex virtual collections", () => {
  expect([...NOINDEX_VIRTUAL_COLLECTIONS]).toEqual([
    "top-rated-all-time",
    "top-rated-weekly",
    "most-liked-all-time",
    "most-liked-weekly",
  ]);
});
