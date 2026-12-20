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

describe("enrichHomepageSections edge cases", () => {
  const catalogue = {
    "hidden-product": { price: 100, images: [NEW] },
    "visible-product": { price: 200, images: [NEW] },
    p1: { price: 300, images: [NEW] },
    p2: { price: 400, images: [NEW] },
    "new-handle": { price: 900, images: [NEW] },
  };

  it("drops a card whose product is hidden or seasonal, including cards saved without productId", () => {
    const sections = [
      {
        category: "BANNER_PRODUCT_GRID_SECTION",
        data: {
          _adminItems: [
            { itemId: "hidden-product", itemType: "product", originalImage: OLD, customImage: "", linkUrl: "/products/hidden-product" },
            { itemId: "visible-product", itemType: "product", originalImage: OLD, customImage: "", linkUrl: "/products/visible-product" },
          ],
          products: [
            { productId: "hidden-product", image: OLD, linkUrl: "/products/hidden-product" },
            { productId: "visible-product", image: OLD, linkUrl: "/products/visible-product" },
          ],
          cards: [{ image: OLD, mainTitle: "Legacy hidden", linkUrl: "/products/hidden-product" }],
        },
      },
    ];

    const [section] = enrichHomepageSections(sections, {
      productsById: catalogue,
      hiddenIds: new Set(["hidden-product"]),
    });

    // الرendered arrays drop the hidden product, both by productId and by linkUrl.
    expect(section.data.products.map((item) => item.productId)).toEqual(["visible-product"]);
    expect(section.data.cards).toEqual([]);
    // _adminItems is filtered too: FloatingCollectionsSection renders that
    // array directly, so a hidden product must disappear there as well.
    expect(section.data._adminItems.map((item) => item.itemId)).toEqual(["visible-product"]);
    expect(section.data._adminItems[0].originalImage).toBe(NEW);
  });

  it("drops a hidden product from _adminItems so the floating section stops rendering it", () => {
    const sections = [
      {
        category: "FLOATING_COLLECTIONS_DESIGN",
        data: {
          _adminItems: [
            { itemId: "hidden-product", itemType: "product", originalImage: OLD, customImage: "", linkUrl: "/products/hidden-product" },
            { itemId: "visible-product", itemType: "product", originalImage: OLD, customImage: "", linkUrl: "/products/visible-product" },
            { itemId: "col-1", itemType: "collection", originalImage: CUSTOM, customImage: CUSTOM, linkUrl: "collections/womens-shawls" },
          ],
        },
      },
    ];

    const [section] = enrichHomepageSections(sections, {
      productsById: catalogue,
      hiddenIds: new Set(["hidden-product"]),
    });

    // The hidden product is gone; the visible product and the collection stay.
    expect(section.data._adminItems.map((item) => item.itemId)).toEqual(["visible-product", "col-1"]);
    expect(section.data._adminItems[0].originalImage).toBe(NEW);
    expect(section.data._adminItems[1].customImage).toBe(CUSTOM);
  });

  it("pairs a repeated product in a tabbed section by tabIndex, not by order", () => {
    const sections = [
      {
        category: "TABBED_TABS_DESIGN",
        data: {
          _adminItems: [
            { itemId: "p1", itemType: "product", tabIndex: 0, originalImage: OLD, customImage: CUSTOM, linkUrl: "/products/p1" },
            { itemId: "p1", itemType: "product", tabIndex: 1, originalImage: OLD, customImage: "", linkUrl: "/products/p1" },
          ],
          products: [
            { productId: "p1", tabIndex: 1, image: OLD },
            { productId: "p1", tabIndex: 0, image: CUSTOM },
          ],
        },
      },
    ];

    const [section] = enrichHomepageSections(sections, { productsById: catalogue });

    // Tab 1 has no override, so it takes the product's current image...
    expect(section.data.products[0].image).toBe(NEW);
    // ...while tab 0 keeps its deliberate custom cover.
    expect(section.data.products[1].image).toBe(CUSTOM);
  });

  it("follows a redirect stub so the card points at the live product", () => {
    const sections = [
      {
        category: "BEST_SELLERS_SECTION",
        data: {
          _adminItems: [
            { itemId: "old-handle", itemType: "product", originalImage: OLD, customImage: "", linkUrl: "/products/old-handle" },
          ],
          products: [{ productId: "old-handle", image: OLD, price: "700", linkUrl: "/products/old-handle" }],
        },
      },
    ];

    const [section] = enrichHomepageSections(sections, {
      productsById: catalogue,
      redirectMap: { "old-handle": "new-handle" },
    });

    const card = section.data.products[0];
    expect(card.productId).toBe("new-handle");
    expect(card.linkUrl).toBe("/products/new-handle");
    expect(card.image).toBe(NEW);
    expect(card.price).toBe(900);
  });

  it("handles a section that carries both cards and products without reusing an admin item", () => {
    const sections = [
      {
        category: "BANNER_EDITORIAL_DESIGN",
        data: {
          _adminItems: [
            { itemId: "p1", itemType: "product", originalImage: OLD, customImage: CUSTOM, linkUrl: "/products/p1" },
            { itemId: "p2", itemType: "product", originalImage: OLD, customImage: "", linkUrl: "/products/p2" },
          ],
          cards: [{ productId: "p1", image: CUSTOM }],
          products: [{ productId: "p2", image: OLD }],
        },
      },
    ];

    const [section] = enrichHomepageSections(sections, { productsById: catalogue });

    expect(section.data.cards[0].image).toBe(CUSTOM);
    expect(section.data.products[0].image).toBe(NEW);
  });
});
