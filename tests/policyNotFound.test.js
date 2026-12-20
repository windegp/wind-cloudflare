import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDoc: vi.fn(), notFound: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("firebase/firestore/lite", () => ({
  doc: vi.fn((_db, _collection, id) => ({ id })),
  getDoc: mocks.getDoc,
}));
vi.mock("@/app/policies/[slug]/PolicyView", () => ({ default: () => null }));

import PolicyPage from "@/app/policies/[slug]/page";

const args = (slug) => ({ params: Promise.resolve({ slug }) });
beforeEach(() => {
  mocks.getDoc.mockReset().mockResolvedValue({ exists: () => false });
  mocks.notFound.mockReset().mockImplementation(() => { throw new Error("NEXT_NOT_FOUND"); });
});

it.each(["shipping-policy", "refund-policy", "terms-of-service", "privacy-policy"])(
  "renders the known policy %s without reading Firestore",
  async (slug) => {
    await expect(PolicyPage(args(slug))).resolves.toBeTruthy();
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.getDoc).not.toHaveBeenCalled();
  },
);

it("returns a real 404 for a slug with no policy document", async () => {
  await expect(PolicyPage(args("bogus-slug-xyz"))).rejects.toThrow("NEXT_NOT_FOUND");
  expect(mocks.notFound).toHaveBeenCalledOnce();
  expect(mocks.getDoc).toHaveBeenCalledOnce();
});

it("still renders a policy the admin created in Firestore", async () => {
  mocks.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ title: "سياسة جديدة" }) });
  await expect(PolicyPage(args("custom-policy"))).resolves.toBeTruthy();
  expect(mocks.notFound).not.toHaveBeenCalled();
});

it("does not turn a Firestore outage into a 404", async () => {
  mocks.getDoc.mockRejectedValue(new Error("unavailable"));
  await expect(PolicyPage(args("bogus-slug-xyz"))).rejects.toThrow("unavailable");
  expect(mocks.notFound).not.toHaveBeenCalled();
});
