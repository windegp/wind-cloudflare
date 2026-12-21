// @vitest-environment jsdom
import { act, createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { createRoot, hydrateRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getPage: vi.fn(), ready: vi.fn(), getDocs: vi.fn(), getDoc: vi.fn(), startAfter: vi.fn() }));
vi.mock("@/context/CartContext", () => ({ useCart: () => ({ offers: [] }) }));
vi.mock("@/context/GlobalLoaderContext", () => ({ usePageReady: () => ({ signalPageReady: mocks.ready }), useGlobalLoader: () => ({ isVisible: false }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/collections/knitwear", notFound: () => { throw new Error("not found"); } }));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: ({ children, href, ...props }) => createElement("a", { href, ...props }, children) };
});
vi.mock("@/components/QuickViewModal", () => ({ default: () => null }));
vi.mock("@/components/products/ProductReviews", () => ({ default: () => null }));
vi.mock("@/components/icons-extra", () => Object.fromEntries(["ChevronDown", "Layout", "ShoppingBag", "ShoppingBasket", "Eye", "Heart", "Star", "X"].map(k => [k, () => null])));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: async () => ({ name: "Knitwear", description: "Winter collection" }), kvSet: vi.fn() }));
vi.mock("@/lib/listingCache", () => ({ getCachedCategoryFirstPage: mocks.getPage }));
vi.mock("firebase/firestore/lite", () => ({
  collection: vi.fn(), doc: vi.fn((_db, _collection, id) => ({ id })), getDoc: mocks.getDoc, getDocs: mocks.getDocs,
  query: vi.fn(), where: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), startAfter: mocks.startAfter,
  documentId: vi.fn(), deleteDoc: vi.fn(), updateDoc: vi.fn(), increment: vi.fn(), setDoc: vi.fn(),
  Timestamp: {}, serverTimestamp: vi.fn(), getCountFromServer: vi.fn(), addDoc: vi.fn(),
}));

import ProductCard from "@/components/products/ProductCard";

const sample = (i) => ({ id: `item-${i}`, handle: `item-${i}`, title: `Sample ${i}`, price: 200, collections: ["knitwear"], reviewsCount: 0 });
beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); });

it("server-renders ProductCard's anchor and title without mounting it", () => {
  const html = renderToStaticMarkup(createElement(ProductCard, sample(1)));
  const holder = document.createElement("div");
  holder.innerHTML = html;
  expect(holder.querySelector('a[href="/products/item-1"] h3')?.textContent).toBe("Sample 1");
});

it.each([1080, 0])("hydrates an already-complete card image (naturalWidth %s) without waiting for onLoad", async (width) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const view = createElement(ProductCard, { ...sample(1), images: ["https://media.example.test/item.webp"] });
  const holder = document.createElement("div");
  holder.innerHTML = renderToString(view);
  document.body.append(holder);
  const image = holder.querySelector('img[loading="lazy"]');
  expect(image.classList.contains("opacity-0")).toBe(true);
  Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: width } });
  let root;
  try {
    await act(async () => { root = hydrateRoot(holder, view); });
    expect(holder.querySelector('img[loading="lazy"]')).toBe(image);
    expect(image.classList.contains("opacity-100")).toBe(width > 0);
    expect(image.classList.contains("opacity-0")).toBe(width === 0);
  } finally {
    if (root) await act(async () => root.unmount());
    holder.remove(); vi.unstubAllGlobals();
  }
});

it("reveals a client-mounted card image on load and hides it on error", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const view = createElement(ProductCard, { ...sample(1), images: ["https://media.example.test/item.webp"] });
  const holder = document.createElement("div");
  document.body.append(holder);
  const root = createRoot(holder);
  try {
    await act(async () => root.render(view));
    const image = holder.querySelector('img[loading="lazy"]');
    expect(image.classList.contains("opacity-0")).toBe(true);
    await act(async () => image.dispatchEvent(new Event("load")));
    expect(image.classList.contains("opacity-100")).toBe(true);
    await act(async () => image.dispatchEvent(new Event("error")));
    expect(image.classList.contains("opacity-0")).toBe(true);
  } finally {
    await act(async () => root.unmount());
    holder.remove(); vi.unstubAllGlobals();
  }
});

it("does not name a plain swatch color when the card photo stays the same", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const image = "https://media.example.test/front.webp";
  const view = createElement(ProductCard, { ...sample(1), images: [image], colors: ["Red"], colorSwatches: { Red: "#f00" } });
  const holder = document.createElement("div");
  document.body.append(holder);
  const root = createRoot(holder);
  try {
    await act(async () => root.render(view));
    const photo = holder.querySelector('img[loading="lazy"]');
    const swatch = holder.querySelector("button[title=Red]");
    expect(swatch).toBeTruthy();
    await act(async () => swatch.click());
    expect(photo.getAttribute("src")).toBe(image);
    expect(photo.alt).toBe("Sample 1");
  } finally {
    await act(async () => root.unmount());
    holder.remove(); vi.unstubAllGlobals();
  }
});

const { default: CategoryPage } = await import("@/app/collections/[slug]/page");
const { default: CategoryView } = await import("@/app/collections/[slug]/CategoryView");
const params = Promise.resolve({ slug: "knitwear" });
const initialProducts = Array.from({ length: 12 }, (_, i) => sample(i + 1));
const categoryLinks = (root) => [...root.querySelectorAll('a[href^="/products/"]:has(h3)')];

it("renders the existing grid with 12 linked titles, one h1 and a matching ItemList", async () => {
  mocks.getPage.mockResolvedValueOnce({ data: { products: initialProducts, lastDocId: "item-12", hasMore: true } });
  const element = await CategoryPage({ params });
  const holder = document.createElement("div");
  holder.innerHTML = renderToStaticMarkup(element);
  expect(holder.querySelectorAll("h1")).toHaveLength(1);
  expect(holder.textContent).toContain("Winter collection");
  const links = categoryLinks(holder).map((node) => node.getAttribute("href"));
  expect(links).toEqual(initialProducts.map((p) => `/products/${p.id}`));
  const collection = JSON.parse(holder.querySelector('script[type="application/ld+json"]').textContent);
  expect(collection.mainEntity["@type"]).toBe("ItemList");
  expect(collection.mainEntity.itemListElement.map(({ url }) => new URL(url).pathname)).toEqual(links);
});

it("keeps the category heading and client loading fallback if the shared getter fails", async () => {
  mocks.getPage.mockRejectedValueOnce(new Error("temporary Firestore failure"));
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const holder = document.createElement("div");
    holder.innerHTML = renderToStaticMarkup(await CategoryPage({ params }));
    expect(holder.querySelectorAll("h1")).toHaveLength(1);
    expect(holder.textContent).toContain("Winter collection");
    expect(categoryLinks(holder)).toHaveLength(0);
    expect(JSON.parse(holder.querySelector('script[type="application/ld+json"]').textContent)).not.toHaveProperty("mainEntity");
  } finally { error.mockRestore(); }
});

it("hydrates without mismatch, fetches one ratings batch, and continues using the seeded cursor", async () => {
  const { reviewsCount: _reviews, ...unrated } = sample(1);
  const cursor = { id: "item-12", data: () => sample(12) };
  mocks.getDoc.mockResolvedValueOnce(cursor);
  mocks.getDocs.mockResolvedValueOnce({ empty: false, docs: [{ id: "item-13", data: () => sample(13) }] });
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ stats: { "item-1": { count: 3, rating: 4.9 } } }) }));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const error = vi.spyOn(console, "error");
  const recoverable = vi.fn();
  const view = createElement(CategoryView, {
    initialSlug: "knitwear",
    initialCategoryData: { name: "Knitwear", description: "Winter collection" },
    initialProducts: [unrated, ...initialProducts.slice(1)],
    initialLastDocId: "item-12",
    initialHasMore: true,
  });
  const holder = document.createElement("div");
  holder.innerHTML = renderToString(view);
  document.body.append(holder);
  let root;
  try {
    await act(async () => { root = hydrateRoot(holder, view, { onRecoverableError: recoverable }); });
    expect(recoverable).not.toHaveBeenCalled();
    expect(error.mock.calls.flat().join(" ")).not.toMatch(/hydration/i);
    expect(mocks.ready).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/api\/product-stats-batch\?/));
    expect(holder.textContent).toContain("4.9");
    const more = [...holder.querySelectorAll("button")].find((button) => button.textContent.includes("اكتشف المزيد"));
    expect(more).toBeTruthy();
    await act(async () => { more.click(); });
    expect(mocks.getDoc).toHaveBeenCalledWith({ id: "item-12" });
    expect(mocks.startAfter).toHaveBeenCalledWith(cursor);
    expect(categoryLinks(holder)).toHaveLength(13);
    expect(fetcher.mock.calls.flat().join(" ")).not.toContain("/api/category-products");
    expect(mocks.ready).toHaveBeenCalledOnce();
  } finally {
    if (root) await act(async () => root.unmount());
    holder.remove(); error.mockRestore(); vi.unstubAllGlobals();
  }
});

it.each(["rejected", "non-2xx"])("falls back once per seeded card when the ratings batch is %s", async (failure) => {
  const fetcher = vi.fn(async (url) => {
    if (url.startsWith("/api/product-stats-batch?")) {
      if (failure === "rejected") throw new Error("network failure");
      return { ok: false };
    }
    if (url === "/api/product-stats?handle=item-1") {
      return { ok: true, json: async () => ({ count: 3, rating: 4.8 }) };
    }
    return { ok: false };
  });
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const products = [sample(1), sample(2)].map(({ reviewsCount, ...product }) => product);
  const view = createElement(CategoryView, {
    initialSlug: "knitwear",
    initialCategoryData: { name: "Knitwear", description: "Winter collection" },
    initialProducts: products,
  });
  const holder = document.createElement("div");
  holder.innerHTML = renderToString(view);
  document.body.append(holder);
  let root;
  try {
    await act(async () => { root = hydrateRoot(holder, view); });
    expect(holder.textContent).toContain("4.8");
    // A user-driven re-render must not retry the failed batch or failed item lookup.
    await act(async () => { holder.querySelector('button[aria-label="عرض 3 أعمدة"]').click(); });
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([
      "/api/product-stats-batch?handles=item-1%2Citem-2",
      "/api/product-stats?handle=item-1",
      "/api/product-stats?handle=item-2",
    ]);
  } finally {
    if (root) await act(async () => root.unmount());
    holder.remove(); vi.unstubAllGlobals();
  }
});

it("renders collection content once, with products and in the empty state", () => {
  const bottomDescription = "## عن القسم\n\nمحتوى القسم مع [رابط داخلي](/collections/bolero).";
  for (const initialProducts of [[sample(1)], []]) {
    const holder = document.createElement("div");
    holder.innerHTML = renderToStaticMarkup(createElement(CategoryView, {
      initialSlug: "knitwear",
      initialCategoryData: { name: "Knitwear", description: "Winter collection", bottomDescription },
      initialProducts,
    }));
    expect(holder.querySelectorAll("h2")).toHaveLength(1);
    expect(holder.querySelector("h2")?.textContent).toBe("عن القسم");
    expect(holder.querySelector('a[href="/collections/bolero"]')?.textContent).toBe("رابط داخلي");
  }
});
