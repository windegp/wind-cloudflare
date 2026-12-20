import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/kv-cache", () => ({ kvGet: vi.fn(), kvSet: vi.fn(async () => true) }));
vi.mock("@/lib/firebase", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("firebase/firestore/lite", () => ({
  collection: vi.fn((db, name) => ({ __collection: name })),
  doc: vi.fn((...a) => ({ __doc: a })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn((collectionRef, whereClause) => ({ collectionRef, whereClause })),
  where: vi.fn((field, op, ids) => ({ field, op, ids })),
  documentId: vi.fn(() => "__docId__"),
}));
vi.mock("next/server", () => ({
  NextResponse: { json: (body, init) => Response.json(body, init) },
}));

import { GET } from "@/app/api/homepage/route";
import { kvGet, kvSet } from "@/lib/kv-cache";
import { getDoc, getDocs } from "firebase/firestore/lite";

const OLD = "https://media.windeg.com/products/old-bg.webp";
const CUSTOM = "https://media.windeg.com/site-media/custom-cover.webp";
const currentImage = (id) => `https://media.windeg.com/products/${id}-fefdfb.webp`;

beforeEach(() => {
  vi.resetAllMocks();
  kvSet.mockResolvedValue(true);
});

describe("GET /api/homepage manual-section image refresh", () => {
  it("pulls the current product image for every card, including past the 30-id Firestore cap", async () => {
    // 35 manual cards: the old slice(0, 30) left the last five stale.
    const ids = Array.from({ length: 35 }, (_, i) => `product-${i}`);
    const layout = {
      sections: [
        {
          category: "BANNER_PRODUCT_GRID_SECTION",
          data: {
            _adminItems: ids.map((id) => ({
              itemId: id,
              itemType: "product",
              originalImage: OLD,
              customImage: id === "product-0" ? CUSTOM : "",
              linkUrl: `/products/${id}`,
            })),
            products: ids.map((id) => ({
              productId: id,
              image: id === "product-0" ? CUSTOM : OLD,
              price: "1",
              linkUrl: `/products/${id}`,
            })),
          },
        },
      ],
    };
    kvGet.mockResolvedValueOnce(null);
    getDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => layout })
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ slides: [] }) });
    getDocs.mockImplementation(async ({ collectionRef, whereClause }) => ({
      docs:
        collectionRef.__collection === "products"
          ? whereClause.ids.map((id) => ({
              id,
              data: () => ({ price: 100, compareAtPrice: "", images: [currentImage(id)], variants: [] }),
            }))
          : [],
    }));

    const body = await (await GET()).json();
    const products = body.data.layout.sections[0].data.products;
    expect(products).toHaveLength(35);
    // Deliberate custom override preserved; every snapshot refreshed.
    expect(products[0].image).toBe(CUSTOM);
    for (const product of products.slice(1)) {
      expect(product.image).toBe(currentImage(product.productId));
    }
    // Bumped cache key: the pre-fix cached payload is never read or written.
    expect(kvGet).toHaveBeenCalledWith("homepage_data_v2");
    expect(kvSet.mock.calls[0][0]).toBe("homepage_data_v2");
  });
});

describe("GET /api/homepage cache hit", () => {
  it("returns the cached manual sections untouched, without Firestore or a rewrite", async () => {
    const cached = {
      layout: {
        sections: [
          {
            category: "BANNER_PRODUCT_GRID_SECTION",
            data: {
              _adminItems: [{ itemId: "p1", itemType: "product", originalImage: OLD, customImage: "" }],
              products: [{ productId: "p1", image: OLD, price: "1", linkUrl: "/products/p1" }],
            },
          },
        ],
      },
      hero: { slides: [] },
    };
    kvGet.mockResolvedValueOnce(cached);

    const body = await (await GET()).json();

    expect(body.source).toBe("cache");
    expect(body.data).toEqual(cached);
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
    expect(kvSet).not.toHaveBeenCalled();
  });
});
