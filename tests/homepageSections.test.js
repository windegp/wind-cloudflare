import { describe, expect, it } from "vitest";
import {
  HOMEPAGE_CACHE_KEY,
  HOMEPAGE_CACHE_KEYS,
  chunkIds,
  enrichHomepageSections,
  homepageProductIds,
  resolveHomepageProductImage,
} from "@/lib/homepageSections";

const OLD = "https://media.windeg.com/products/old-bg.webp";
const NEW = "https://media.windeg.com/products/new-fefdfb.webp";
const SECOND = "https://media.windeg.com/products/second.webp";
const CUSTOM = "https://media.windeg.com/site-media/custom-cover.webp";

describe("resolveHomepageProductImage", () => {
  it("replaces a stale stored snapshot with the product's current first image", () => {
    expect(
      resolveHomepageProductImage({
        storedImage: OLD,
        originalImage: OLD,
        customImage: "",
        product: { images: [NEW, SECOND] },
      }),
    ).toBe(NEW);
  });

  it("keeps the stored image while it is still in the current gallery (same photo, reordered)", () => {
    expect(
      resolveHomepageProductImage({
        storedImage: SECOND,
        originalImage: SECOND,
        customImage: "",
        product: { images: [NEW, SECOND] },
      }),
    ).toBe(SECOND);
  });

  it("preserves a deliberate custom override that differs from the original snapshot", () => {
    expect(
      resolveHomepageProductImage({
        storedImage: CUSTOM,
        originalImage: OLD,
        customImage: CUSTOM,
        product: { images: [NEW, SECOND] },
      }),
    ).toBe(CUSTOM);
  });

  it("treats customImage equal to originalImage as a snapshot, not an override (legacy parse)", () => {
    expect(
      resolveHomepageProductImage({
        storedImage: OLD,
        originalImage: OLD,
        customImage: OLD,
        product: { images: [NEW] },
      }),
    ).toBe(NEW);
  });

  it("falls back to the stored image when the product has no current image", () => {
    expect(
      resolveHomepageProductImage({
        storedImage: OLD,
        originalImage: OLD,
        customImage: "",
        product: { images: [] },
      }),
    ).toBe(OLD);
    expect(
      resolveHomepageProductImage({
        storedImage: OLD,
        originalImage: OLD,
        customImage: "",
        product: undefined,
      }),
    ).toBe(OLD);
  });

  it("uses mainImage when the gallery array is absent", () => {
    expect(
      resolveHomepageProductImage({
        storedImage: OLD,
        originalImage: OLD,
        customImage: "",
        product: { mainImage: NEW },
      }),
    ).toBe(NEW);
  });
});

describe("enrichHomepageSections", () => {
  const productsById = {
    "half-zipped-sweater": { price: 795, compareAtPrice: "", images: [NEW, SECOND] },
    "custom-product": { price: 500, compareAtPrice: "", images: [NEW] },
    "legacy-card": { price: 300, compareAtPrice: "", images: [NEW] },
  };

  it("refreshes image alongside price for manual product sections (live shape)", () => {
    const sections = [
      {
        category: "BANNER_PRODUCT_GRID_SECTION",
        data: {
          _adminItems: [
            {
              itemId: "half-zipped-sweater",
              itemType: "product",
              originalImage: OLD,
              customImage: "",
              linkUrl: "/products/half-zipped-sweater",
            },
          ],
          products: [
            {
              productId: "half-zipped-sweater",
              image: OLD,
              price: "700",
              linkUrl: "/products/half-zipped-sweater",
            },
          ],
        },
      },
    ];
    const [section] = enrichHomepageSections(sections, { productsById });
    expect(section.data.products[0].image).toBe(NEW);
    expect(section.data.products[0].price).toBe(795);
    // Floating-style sections render _adminItems directly.
    expect(section.data._adminItems[0].originalImage).toBe(NEW);
  });

  it("preserves a custom override on the card and in _adminItems", () => {
    const sections = [
      {
        category: "BEST_SELLERS_SECTION",
        data: {
          _adminItems: [
            {
              itemId: "custom-product",
              itemType: "product",
              originalImage: OLD,
              customImage: CUSTOM,
              linkUrl: "/products/custom-product",
            },
          ],
          products: [
            { productId: "custom-product", image: CUSTOM, price: "500", linkUrl: "/products/custom-product" },
          ],
        },
      },
    ];
    const [section] = enrichHomepageSections(sections, { productsById });
    expect(section.data.products[0].image).toBe(CUSTOM);
    expect(section.data._adminItems[0].customImage).toBe(CUSTOM);
    expect(section.data._adminItems[0].originalImage).toBe(OLD);
  });

  it("enriches legacy cards that have no productId, via _adminItems pairing", () => {
    const sections = [
      {
        category: "FEATURED_SECTION",
        data: {
          _adminItems: [
            {
              itemId: "legacy-card",
              itemType: "product",
              originalImage: OLD,
              customImage: "",
              linkUrl: "/products/legacy-card",
            },
          ],
          cards: [{ image: OLD, mainTitle: "Legacy", linkUrl: "/products/legacy-card", price: "250" }],
        },
      },
    ];
    const [section] = enrichHomepageSections(sections, { productsById });
    expect(section.data.cards[0].image).toBe(NEW);
    expect(section.data.cards[0].productId).toBe("legacy-card");
    expect(section.data.cards[0].price).toBe(300);
  });

  it("leaves collection cards untouched", () => {
    const sections = [
      {
        category: "FLOATING_COLLECTIONS_SECTION",
        data: {
          _adminItems: [
            {
              itemId: "collection-id",
              itemType: "collection",
              originalImage: OLD,
              customImage: CUSTOM,
              linkUrl: "collections/womens-shawls",
            },
          ],
          cards: [{ image: CUSTOM, mainTitle: "Shawls", linkUrl: "collections/womens-shawls" }],
        },
      },
    ];
    const [section] = enrichHomepageSections(sections, { productsById });
    expect(section.data.cards[0].image).toBe(CUSTOM);
    expect(section.data._adminItems[0].customImage).toBe(CUSTOM);
  });

  it("collects product ids from products, cards and _adminItems, and chunks past 30", () => {
    const sections = [
      {
        data: {
          _adminItems: [{ itemId: "a", itemType: "product" }, { itemId: "col", itemType: "collection" }],
          products: [{ productId: "b" }],
          cards: [{ productId: "c" }, { linkUrl: "/products/d" }],
        },
      },
    ];
    expect(homepageProductIds(sections).sort()).toEqual(["a", "b", "c", "d"]);
    const ids = Array.from({ length: 65 }, (_, i) => `p${i}`);
    expect(chunkIds(ids, 30).map((c) => c.length)).toEqual([30, 30, 5]);
  });
});

describe("homepage cache key", () => {
  it("is bumped so the pre-fix cached payload is not served, and invalidations clear both keys", () => {
    expect(HOMEPAGE_CACHE_KEY).toBe("homepage_data_v2");
    expect(HOMEPAGE_CACHE_KEYS).toEqual(["homepage_data_v2", "homepage_data_v1"]);
  });
});
