import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocs: vi.fn(), notFound: vi.fn(), kvSet: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(), category: null }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/listingCache", () => ({ getCachedCategoryFirstPage: async () => null }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: async () => mocks.category, kvSet: mocks.kvSet }));
vi.mock("firebase/firestore/lite", () => ({
  collection: vi.fn(), query: vi.fn(), where: vi.fn(), limit: vi.fn(), getDocs: mocks.getDocs,
  doc: vi.fn(), getDoc: vi.fn(), setDoc: mocks.setDoc, updateDoc: mocks.updateDoc,
}));
vi.mock("@/app/collections/[slug]/CategoryView", () => ({ default: () => null }));

import CategoryPage, { generateMetadata } from "@/app/collections/[slug]/page";

const args = (slug) => ({ params: Promise.resolve({ slug }) });
const viewProps = (page) => page.props.children.at(-1).props;
const jsonLd = (page, i = 0) => JSON.parse(page.props.children[i].props.dangerouslySetInnerHTML.__html);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notFound.mockReset().mockImplementation(() => { throw new Error("NEXT_NOT_FOUND"); });
});

it("shows the approved Arabic name as the H1 data for a collection whose stored name is English", async () => {
  mocks.category = { name: "Hoodie", subtitle: "", description: "" };
  const page = await CategoryPage(args("hoodie"));
  expect(viewProps(page).initialCategoryData.name).toBe("هوديز نسائية");
  expect(jsonLd(page, 0).name).toBe("هوديز نسائية");
  expect(jsonLd(page, 1).itemListElement.at(-1).name).toBe("هوديز نسائية");
  expect(mocks.setDoc).not.toHaveBeenCalled();
  expect(mocks.updateDoc).not.toHaveBeenCalled();
});

it("keeps an admin seoTitle as the displayed name when it exists", async () => {
  mocks.category = { name: "Hoodie", seoTitle: "هوديز شتوية", subtitle: "", description: "" };
  const page = await CategoryPage(args("hoodie"));
  expect(viewProps(page).initialCategoryData.name).toBe("هوديز شتوية");
});

it("keeps the stored name for a collection that is not one of the six", async () => {
  mocks.category = { name: "Bolero", subtitle: "", description: "" };
  const page = await CategoryPage(args("bolero"));
  expect(viewProps(page).initialCategoryData.name).toBe("Bolero");
  expect(await generateMetadata(args("bolero"))).toMatchObject({ title: "Bolero | WIND" });
});

it("uses the same Arabic name in the metadata title", async () => {
  mocks.category = { name: "dress", subtitle: "", description: "" };
  const meta = await generateMetadata(args("dress"));
  expect(meta.title).toBe("فساتين نسائية | WIND");
  expect(meta.description).toContain("فساتين نسائية");
});
