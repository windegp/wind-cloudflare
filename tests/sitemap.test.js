import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocs: vi.fn(), kvGet: vi.fn(), kvSet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: mocks.kvSet }));
vi.mock("firebase/firestore/lite", () => ({
  collection: (_, name) => name,
  limit: (n) => n,
  query: (name, limit) => ({ name, limit }),
  getDocs: mocks.getDocs,
}));

import sitemap from "@/app/sitemap";

const doc = (id, data) => ({ id, data: () => data });

it("lists real and virtual collections and visible products with a stable home lastmod", async () => {
  let cached;
  mocks.kvGet.mockImplementation(async () => cached);
  mocks.kvSet.mockImplementation(async (_, value) => { cached = JSON.parse(JSON.stringify(value)); });
  mocks.getDocs.mockImplementation(async ({ name }) => ({ docs: name === "products" ? [
    doc("older", { updatedAt: "2026-11-04T00:00:00Z" }),
    doc("newer", { updatedAt: { seconds: 1794960000 } }),
    doc("season's-coat", { status: "active", variants: [{ inventoryStatus: "SEASONAL" }] }),
    doc("hidden", { status: "hidden" }),
    doc("draft", { status: "DRAFT" }),
    // رابط محوّل لا يدخل الـ sitemap، وتاريخه الأحدث لا يلوث lastmod الرئيسية
    doc("moved", { status: "Redirected", updatedAt: "2027-01-01T00:00:00Z" }),
    doc("archived", { status: "archived" }),
    doc("unpublished", { status: "unpublished" }),
  ] : [doc("collection-id", { slug: "/knitwear" }), doc("winter", { slug: "/women's-winter-collection" }), doc("sale", {})] }));

  const first = await sitemap();
  const second = await sitemap();
  expect(second).toEqual(first);
  expect(first[0].lastModified).toEqual(new Date(1794960000000));
  expect(first.map(({ url }) => new URL(url).pathname)).toEqual([
    "/", "/guides", "/guides/choosing-size-by-weight", "/guides/melton-vs-knit-vs-jokh",
    "/guides/choosing-a-long-bolero",
    "/collections/shop-all", "/collections/sale", "/collections/knitwear",
    "/collections/women%27s-winter-collection", "/products/older", "/products/newer", "/products/season%27s-coat",
  ]);
  expect(mocks.kvSet).toHaveBeenCalledExactlyOnceWith("sitemap_v2", expect.objectContaining({ products: expect.any(Array), collections: expect.any(Array) }));
  expect(mocks.getDocs.mock.calls.flat()).toEqual([{ name: "products", limit: 1000 }, { name: "collections", limit: 200 }]);
});

it("keeps available product links and does not cache a partial Firestore result", async () => {
  vi.clearAllMocks();
  mocks.kvGet.mockResolvedValue(undefined);
  mocks.getDocs.mockImplementation(async ({ name }) => {
    if (name === "collections") throw new Error("collection read failed");
    return { docs: [doc("available", {})] };
  });
  const entries = await sitemap();
  expect(entries.map(({ url }) => url)).toContain("https://windeg.com/products/available");
  expect(mocks.kvSet).not.toHaveBeenCalled();
});

it("keeps noindex collection pages out of the sitemap", async () => {
  vi.clearAllMocks();
  let cached;
  mocks.kvGet.mockImplementation(async () => cached);
  mocks.kvSet.mockImplementation(async (_, value) => { cached = JSON.parse(JSON.stringify(value)); });
  mocks.getDocs.mockImplementation(async ({ name }) => ({
    docs: name === "products" ? [] : [
      doc("a", { slug: "/top-rated-all-time" }),
      doc("b", { slug: "/most-liked-weekly" }),
      doc("c", { slug: "/knitwear" }),
    ],
  }));

  const paths = (await sitemap()).map(({ url }) => new URL(url).pathname);
  expect(paths).toContain("/collections/knitwear");
  expect(paths).not.toContain("/collections/top-rated-all-time");
  expect(paths).not.toContain("/collections/most-liked-weekly");
});
