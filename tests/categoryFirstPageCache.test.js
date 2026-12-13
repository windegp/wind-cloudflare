import { beforeEach, expect, it, vi } from "vitest";

vi.mock("firebase/firestore/lite", () => ({
  collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), limit: vi.fn(),
  orderBy: vi.fn(), query: vi.fn(), startAfter: vi.fn(), where: vi.fn(),
}));

import { getDocs } from "firebase/firestore/lite";
import { getCachedCategoryFirstPage, LISTING_TTL_SECONDS } from "@/lib/listingCache";

const db = vi.fn(() => ({}));
const kvGet = vi.fn();
const kvSet = vi.fn();
const read = (slug) => getCachedCategoryFirstPage(db, slug, { kvGet, kvSet });

beforeEach(() => {
  vi.clearAllMocks();
  kvGet.mockResolvedValue(null);
  getDocs.mockResolvedValue({ empty: true, docs: [] });
});

it("does not initialize Firestore or query it on a cache hit", async () => {
  const data = { products: [{ id: "p1" }], lastDocId: "p1", hasMore: false };
  kvGet.mockResolvedValue(data);
  expect(await read("shawls")).toEqual({ data, cache: "HIT" });
  expect(kvGet).toHaveBeenCalledExactlyOnceWith("catpage_v2:shawls");
  expect(db).not.toHaveBeenCalled();
  expect(getDocs).not.toHaveBeenCalled();
  expect(kvSet).not.toHaveBeenCalled();
});

it("caches a nonempty miss once with the existing six-hour TTL", async () => {
  getDocs.mockResolvedValue({ empty: false, docs: [{ id: "p1", data: () => ({ title: "Shawl" }) }] });
  const data = { products: [{ id: "p1", title: "Shawl" }], lastDocId: "p1", hasMore: false };
  expect(await read("shawls")).toEqual({ data, cache: "MISS" });
  expect(db).toHaveBeenCalledOnce();
  expect(kvSet).toHaveBeenCalledExactlyOnceWith("catpage_v2:shawls", data, LISTING_TTL_SECONDS);
});

it("never caches an empty result", async () => {
  expect(await read("shawls")).toEqual({ data: { products: [], lastDocId: null, hasMore: false }, cache: "MISS" });
  expect(db).toHaveBeenCalledOnce();
  expect(kvSet).not.toHaveBeenCalled();
});

it.each(["", "a/b", "top-rated-all-time"])("touches neither KV nor Firestore for %j", async (slug) => {
  expect(await read(slug)).toBeNull();
  expect(kvGet).not.toHaveBeenCalled();
  expect(kvSet).not.toHaveBeenCalled();
  expect(db).not.toHaveBeenCalled();
  expect(getDocs).not.toHaveBeenCalled();
});

it("filters stale draft, redirect and seasonal rows on hits without moving the cursor", async () => {
  const data = { products: [
    { id: "draft", status: "Draft" },
    { id: "visible", status: "Active" },
    { id: "seasonal", status: "Active", variants: [{ inventoryStatus: "SEASONAL" }] },
    { id: "redirect", status: "Redirected" },
  ], lastDocId: "redirect", hasMore: true };
  kvGet.mockResolvedValue(data);
  expect(await read("shawls")).toEqual({ cache: "HIT", data: {
    products: [data.products[1]], lastDocId: "redirect", hasMore: true,
  } });
  expect(db).not.toHaveBeenCalled();
  expect(kvSet).not.toHaveBeenCalled();
});
