import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kvGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: vi.fn() }));
vi.mock("@/lib/getSiteSettingsServer", () => ({ getSiteSettingsServer: async () => null }));
vi.mock("@/lib/getProductStatsServer", () => ({ getProductStatsServer: async () => null }));
vi.mock("@/app/products/[id]/ProductView", () => ({ default: () => null }));

import ProductPage from "@/app/products/[id]/page";
import {
  galleryIndexOfImage,
  resolveRequestedColor,
  resolveRequestedColorSelection,
} from "@/lib/variantOptions";

const product = {
  id: "half-zip",
  title: "Half Zip",
  price: 620,
  collections: ["new-arrivals"],
  options: [
    { name: "Color", values: "Burgundy, Baby Blue, Pink, Olive" },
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

const productWithSwatches = {
  ...product,
  images: ["https://media.example/1.jpg", "https://media.example/2.jpg", "https://media.example/3.jpg"],
  colorSwatches: {
    Burgundy: "https://media.example/1.jpg",
    "Baby Blue": "https://media.example/2.jpg",
    Pink: "#F0B7C8",
    Olive: "https://media.example/not-in-gallery.jpg",
  },
};

describe("resolveRequestedColorSelection (?color= resolved on the server)", () => {
  it("returns the stored colour and its swatch image", () => {
    expect(resolveRequestedColorSelection(productWithSwatches, "baby-blue")).toEqual({
      color: "Baby Blue",
      image: "https://media.example/2.jpg",
    });
  });

  it("keeps the colour but no image when the swatch value is not an image", () => {
    expect(resolveRequestedColorSelection(productWithSwatches, "pink")).toEqual({
      color: "Pink",
      image: "",
    });
  });

  it("still returns the swatch image when it is not one of the gallery images", () => {
    expect(resolveRequestedColorSelection(productWithSwatches, "olive")).toEqual({
      color: "Olive",
      image: "https://media.example/not-in-gallery.jpg",
    });
    // الصورة مش من صور المعرض، فالـ thumbnail بيرجع لأول صورة زي السلوك القديم.
    expect(galleryIndexOfImage(productWithSwatches.images, "https://media.example/not-in-gallery.jpg")).toBe(0);
  });

  it("returns nothing for a colour the product does not have", () => {
    expect(resolveRequestedColorSelection(productWithSwatches, "green")).toEqual({ color: "", image: "" });
    expect(resolveRequestedColorSelection(productWithSwatches, "")).toEqual({ color: "", image: "" });
  });
});

describe("galleryIndexOfImage (active thumbnail)", () => {
  const images = ["a.jpg", "b.jpg", "c.jpg"];

  it("returns the position of the image in the gallery", () => {
    expect(galleryIndexOfImage(images, "b.jpg")).toBe(1);
    expect(galleryIndexOfImage(images, "c.jpg")).toBe(2);
  });

  it("falls back to the first thumbnail for an image outside the gallery", () => {
    expect(galleryIndexOfImage(images, "z.jpg")).toBe(0);
    expect(galleryIndexOfImage(images, "")).toBe(0);
    expect(galleryIndexOfImage(undefined, "b.jpg")).toBe(0);
  });
});

// الصفحة بترجّع <Suspense fallback={skeleton}><ProductPageContent/></Suspense>،
// فبنفكّ الـSuspense عشان نفحص نفس شجرة المحتوى اللي بتترندر.
const renderProductPage = async (args) => {
  const page = await ProductPage(args);
  const content = page.props.children;
  return content.type(content.props);
};

describe("product page ?color= handling", () => {
  const renderPage = async (searchParams) => {
    mocks.kvGet.mockResolvedValueOnce(productWithSwatches);
    return renderProductPage({
      params: Promise.resolve({ id: "half-zip" }),
      searchParams: Promise.resolve(searchParams),
    });
  };

  it("passes ?color= to ProductView alongside the existing ?cat= breadcrumb", async () => {
    mocks.kvGet.mockResolvedValueOnce(product);
    const page = await renderProductPage({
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
    const page = await renderProductPage({
      params: Promise.resolve({ id: "half-zip" }),
      searchParams: Promise.resolve({}),
    });
    expect(page.props.children[2].props.requestedColor).toBe("");
  });

  it("sends the resolved colour and swatch image so the first paint is the requested colour", async () => {
    const page = await renderPage({ color: "baby-blue" });
    const view = page.props.children[2];
    expect(view.props.requestedColor).toBe("baby-blue");
    expect(view.props.initialColorName).toBe("Baby Blue");
    expect(view.props.initialColorImage).toBe("https://media.example/2.jpg");
  });

  it("sends no initial colour for an unknown value, so the default colour stays", async () => {
    const page = await renderPage({ color: "green" });
    const view = page.props.children[2];
    expect(view.props.initialColorName).toBe("");
    expect(view.props.initialColorImage).toBe("");
  });

  it("keeps the product JSON-LD image list independent of ?color=", async () => {
    const page = await renderPage({ color: "baby-blue" });
    const productLd = JSON.parse(page.props.children[0].props.dangerouslySetInnerHTML.__html);
    expect(productLd.image).toEqual(productWithSwatches.images);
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
