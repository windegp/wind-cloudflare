import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kvGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: vi.fn() }));
vi.mock("@/lib/getSiteSettingsServer", () => ({ getSiteSettingsServer: async () => null }));
vi.mock("@/lib/getProductStatsServer", () => ({ getProductStatsServer: async () => null }));
vi.mock("@/app/products/[id]/ProductView", () => ({ default: () => null }));

import ProductPage from "@/app/products/[id]/page";
import { resolveRequestedColor } from "@/lib/variantOptions";

const product = {
  id: "half-zip",
  title: "Half Zip",
  price: 620,
  collections: ["new-arrivals"],
  options: [
    { name: "Color", values: "Burgundy, Baby Blue, Pink" },
    { name: "Size", values: "One Size" },
  ],
};

describe("resolveRequestedColor (?color= preselection)", () => {
  it("matches a stored color exactly and returns the stored name", () => {
    expect(resolveRequestedColor(product, "Baby Blue")).toBe("Baby Blue");
    expect(resolveRequestedColor(product, "Pink")).toBe("Pink");
  });

  it("accepts slug, case and spacing variants from catalog/ad links", () => {
    expect(resolveRequestedColor(product, "baby-blue")).toBe("Baby Blue");
    expect(resolveRequestedColor(product, "BABY_BLUE")).toBe("Baby Blue");
    expect(resolveRequestedColor(product, "  burgundy ")).toBe("Burgundy");
  });

  it("matches Arabic color names, including the slug form", () => {
    const arabic = { options: [{ name: "اللون", values: "بني, أزرق فاتح, أسود" }] };
    expect(resolveRequestedColor(arabic, "أزرق فاتح")).toBe("أزرق فاتح");
    expect(resolveRequestedColor(arabic, "أزرق-فاتح")).toBe("أزرق فاتح");
  });

  it("reads colors from variants and from the legacy colors list", () => {
    const fromVariants = {
      variants: [
        { option1Name: "Color", option1Value: "Beige" },
        { option1Name: "Color", option1Value: "Black" },
      ],
    };
    expect(resolveRequestedColor(fromVariants, "black")).toBe("Black");
    expect(resolveRequestedColor({ colors: [{ name: "White" }, "Navy"] }, "navy")).toBe("Navy");
    expect(resolveRequestedColor({ options: { colors: ["White", "Navy"] } }, "white")).toBe("White");
  });

  it("ignores unknown, empty and non-string values so the default stays", () => {
    expect(resolveRequestedColor(product, "Green")).toBe("");
    expect(resolveRequestedColor(product, "")).toBe("");
    expect(resolveRequestedColor(product, "   ")).toBe("");
    expect(resolveRequestedColor(product, undefined)).toBe("");
    expect(resolveRequestedColor(product, null)).toBe("");
    expect(resolveRequestedColor(null, "Pink")).toBe("");
    expect(resolveRequestedColor(product, ["pink", "burgundy"])).toBe("Pink");
  });
});

describe("product page ?color= handling", () => {
  it("passes ?color= to ProductView alongside the existing ?cat= breadcrumb", async () => {
    mocks.kvGet.mockResolvedValueOnce(product);
    const page = await ProductPage({
      params: Promise.resolve({ id: "half-zip" }),
      searchParams: Promise.resolve({ cat: "womens-pants", color: "baby-blue" }),
    });
    const view = page.props.children[2];
    expect(view.props.requestedColor).toBe("baby-blue");
    expect(view.props.breadcrumbCategory).toEqual({
      cleanName: "Womens Pants",
      href: "/collections/womens-pants",
    });
  });

  it("passes an empty requestedColor when ?color= is absent", async () => {
    mocks.kvGet.mockResolvedValueOnce(product);
    const page = await ProductPage({
      params: Promise.resolve({ id: "half-zip" }),
      searchParams: Promise.resolve({}),
    });
    expect(page.props.children[2].props.requestedColor).toBe("");
  });

  it("keeps ?color= (and ?cat=) when redirecting a migrated handle", async () => {
    mocks.kvGet.mockResolvedValueOnce({ status: "Redirected", redirectedTo: "new-handle" });
    let thrown = null;
    try {
      await ProductPage({
        params: Promise.resolve({ id: "old-handle" }),
        searchParams: Promise.resolve({ cat: "knitwear", color: "baby blue" }),
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).not.toBeNull();
    expect(String(thrown.digest || thrown.message)).toContain(
      "/products/new-handle?cat=knitwear&color=baby+blue"
    );
  });
});
