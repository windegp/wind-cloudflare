import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocs: vi.fn(), notFound: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/listingCache", () => ({ getCachedCategoryFirstPage: async () => null }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: async () => null, kvSet: async () => {} }));
vi.mock("firebase/firestore/lite", () => ({
  collection: vi.fn(), query: vi.fn(), where: vi.fn(), limit: vi.fn(), getDocs: mocks.getDocs,
}));
vi.mock("@/app/collections/[slug]/CategoryView", () => ({ default: () => null }));

import CategoryPage, { generateMetadata } from "@/app/collections/[slug]/page";

const args = (slug) => ({ params: Promise.resolve({ slug }) });
beforeEach(() => {
  mocks.getDocs.mockReset().mockResolvedValue({ empty: true });
  mocks.notFound.mockReset().mockImplementation(() => { throw new Error("NEXT_NOT_FOUND"); });
});

it("returns missing-category metadata and calls notFound for an unknown slug", async () => {
  expect(await generateMetadata(args("not-a-category"))).toEqual({
    title: "القسم غير موجود | WIND", robots: { index: false, follow: false },
  });
  await expect(CategoryPage(args("not-a-category"))).rejects.toThrow("NEXT_NOT_FOUND");
  expect(mocks.notFound).toHaveBeenCalledOnce();
});

it.each(["shop-all", "sale", "top-rated-all-time", "top-rated-weekly", "most-liked-all-time", "most-liked-weekly"])("keeps %s visible and indexable without a Firestore document", async (slug) => {
  expect(await generateMetadata(args(slug))).toMatchObject({
    alternates: { canonical: `https://windeg.com/collections/${slug}` },
  });
  const page = await CategoryPage(args(slug));
  expect(page.props.children.at(-1).props.initialSlug).toBe(slug);
  expect(mocks.notFound).not.toHaveBeenCalled();
});

it("does not mistake a Firestore outage for a missing collection", async () => {
  mocks.getDocs.mockRejectedValue(new Error("unavailable"));
  await expect(CategoryPage(args("knitwear"))).rejects.toThrow("unavailable");
  expect(mocks.notFound).not.toHaveBeenCalled();
});
