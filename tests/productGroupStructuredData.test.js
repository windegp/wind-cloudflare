import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kvGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: vi.fn() }));
vi.mock("@/lib/getSiteSettingsServer", () => ({ getSiteSettingsServer: async () => null }));
vi.mock("@/lib/getProductStatsServer", () => ({ getProductStatsServer: async () => null }));
vi.mock("@/app/products/[id]/ProductView", () => ({ default: () => null }));

import ProductPage from "@/app/products/[id]/page";
import { buildProductJsonLd, buildShippingDetailsJsonLd } from "@/lib/seo-helpers";
import { extractProductVariants } from "@/lib/variantOptions";

const IN_STOCK = "https://schema.org/InStock";
const OUT_OF_STOCK = "https://schema.org/OutOfStock";

// منتج حقيقي الشكل: ٣ ألوان × مقاس واحد، وكل لون له سجل variant بسعره ومخزونه.
const bolero = {
  id: "classic-long-bolero",
  title: "بوليرو كلاسيك طويل",
  price: 595,
  material: "تريكو",
  images: ["https://media.windeg.com/products/bolero-0.jpg", "https://media.windeg.com/products/bolero-1.jpg"],
  options: [
    { name: "Color", values: "purple, olive, burgundy" },
    { name: "Size", values: "One Size - [50:85kg]" },
  ],
  variants: [
    { option1Name: "Color", option1Value: "purple", option2Name: "Size", option2Value: "One Size - [50:85kg]", variantId: "var_purple", price: "595", inventoryStatus: "IN_STOCK" },
    { option1Name: "Color", option1Value: "olive", option2Name: "Size", option2Value: "One Size - [50:85kg]", variantId: "var_olive", price: "620", inventoryStatus: "OUT_OF_STOCK" },
    { option1Name: "Color", option1Value: "burgundy", option2Name: "Size", option2Value: "One Size - [50:85kg]", variantId: "var_burgundy", price: "", inventoryStatus: "LOW_STOCK" },
  ],
};

it("turns a colour-variant product into a ProductGroup with one Product per real variant", () => {
  const jsonLd = buildProductJsonLd(bolero, bolero.id, { availability: IN_STOCK });

  expect(jsonLd["@type"]).toBe("ProductGroup");
  expect(jsonLd.productGroupID).toBe("classic-long-bolero");
  expect(jsonLd.variesBy).toEqual(["https://schema.org/color"]);
  // اللون بيتغيّر، فما ينفعش يبقى قيمة واحدة على الأب. المقاس ثابت فيفضل نص واحد.
  expect(jsonLd).not.toHaveProperty("color");
  expect(jsonLd.size).toBe("One Size - [50:85kg]");

  expect(jsonLd.hasVariant).toHaveLength(3);
  expect(jsonLd.hasVariant.map((variant) => [variant.color, variant.size])).toEqual([
    ["purple", "One Size - [50:85kg]"],
    ["olive", "One Size - [50:85kg]"],
    ["burgundy", "One Size - [50:85kg]"],
  ]);
  expect(jsonLd.hasVariant[0]).toMatchObject({
    "@type": "Product",
    sku: "var_purple",
    name: "بوليرو كلاسيك طويل - purple / One Size - [50:85kg]",
    image: "https://media.windeg.com/products/bolero-0.jpg",
    color: "purple",
    size: "One Size - [50:85kg]",
  });
  // رقم فريد لكل variant، وصورة واحدة أساسية بدل تكرار كل صور المنتج.
  expect(new Set(jsonLd.hasVariant.map((variant) => variant.sku)).size).toBe(3);
});

it("gives each variant its own price and availability, falling back to the product price", () => {
  const jsonLd = buildProductJsonLd(bolero, bolero.id, { availability: IN_STOCK });

  expect(jsonLd.hasVariant.map((variant) => variant.offers.price)).toEqual([595, 620, 595]);
  expect(jsonLd.hasVariant.map((variant) => variant.offers.availability)).toEqual([
    IN_STOCK,
    OUT_OF_STOCK,
    IN_STOCK,
  ]);
  expect(jsonLd.hasVariant[0].offers).toMatchObject({
    "@type": "Offer",
    url: "https://windeg.com/products/classic-long-bolero",
    priceCurrency: "EGP",
    itemCondition: "https://schema.org/NewCondition",
    seller: { "@id": "https://windeg.com/#store" },
  });
});

it("never invents a colour/size combination that is not in the catalogue", () => {
  // الخيارات تقول ٢ لون × ٢ مقاس = ٤ احتمالات، لكن الموجود فعلاً ٣ تركيبات بس.
  const product = {
    title: "هودي",
    price: 620,
    options: [
      { name: "Color", values: "beige, black" },
      { name: "Size", values: "L, XL" },
    ],
    variants: [
      { option1Name: "Color", option1Value: "beige", option2Name: "Size", option2Value: "L", variantId: "v1", price: "620", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "beige", option2Name: "Size", option2Value: "XL", variantId: "v2", price: "620", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "black", option2Name: "Size", option2Value: "L", variantId: "v3", price: "620", inventoryStatus: "IN_STOCK" },
    ],
  };
  const jsonLd = buildProductJsonLd(product, "hoodie", { availability: IN_STOCK });

  expect(jsonLd.variesBy).toEqual(["https://schema.org/color", "https://schema.org/size"]);
  expect(jsonLd).not.toHaveProperty("color");
  expect(jsonLd).not.toHaveProperty("size");
  expect(jsonLd.hasVariant.map((variant) => [variant.color, variant.size])).toEqual([
    ["beige", "L"],
    ["beige", "XL"],
    ["black", "L"],
  ]);
});

it("keeps a plain Product with single scalars when the product has one colour and one size", () => {
  const product = {
    title: "بلوفر",
    price: 480,
    options: [
      { name: "Color", values: "أسود" },
      { name: "Size", values: "One Size" },
    ],
    variants: [
      { option1Name: "Color", option1Value: "أسود", option2Name: "Size", option2Value: "One Size", variantId: "v1", price: "480", inventoryStatus: "IN_STOCK" },
    ],
  };
  const jsonLd = buildProductJsonLd(product, "pullover", { availability: IN_STOCK });

  expect(jsonLd["@type"]).toBe("Product");
  expect(jsonLd.color).toBe("أسود");
  expect(jsonLd.size).toBe("One Size");
  expect(jsonLd).not.toHaveProperty("productGroupID");
  expect(jsonLd).not.toHaveProperty("variesBy");
  expect(jsonLd).not.toHaveProperty("hasVariant");
});

it("leaves every other structured-data field exactly as it was", () => {
  const shippingDetails = buildShippingDetailsJsonLd({ promotions: { shippingCost: 70 } });
  const jsonLd = buildProductJsonLd(
    { ...bolero, sku: "SKU-27", description: "<p>بوليرو تريكو</p>", seo: { description: "" } },
    bolero.id,
    { availability: IN_STOCK, shippingDetails, stats: { rating: 4.8, count: 12 }, category: { cleanName: "Knitwear" } },
  );

  expect(jsonLd["@context"]).toBe("https://schema.org");
  expect(jsonLd.name).toBe("بوليرو كلاسيك طويل");
  expect(jsonLd.sku).toBe("SKU-27");
  expect(jsonLd.brand).toEqual({ "@type": "Brand", name: "WIND" });
  expect(jsonLd.description).toBe("بوليرو تريكو");
  expect(jsonLd.category).toBe("Knitwear");
  expect(jsonLd.material).toBe("تريكو");
  expect(jsonLd.image).toEqual(bolero.images);
  expect(jsonLd.offers).toEqual({
    "@type": "Offer",
    url: "https://windeg.com/products/classic-long-bolero",
    priceCurrency: "EGP",
    price: 595,
    availability: IN_STOCK,
    itemCondition: "https://schema.org/NewCondition",
    seller: { "@id": "https://windeg.com/#store" },
    shippingDetails,
  });
  expect(jsonLd.aggregateRating).toEqual({
    "@type": "AggregateRating",
    ratingValue: 4.8,
    reviewCount: 12,
    bestRating: 5,
    worstRating: 1,
  });
  expect(jsonLd.offers).not.toHaveProperty("hasMerchantReturnPolicy");
});

it("drops duplicate combinations and variants with no real colour or size", () => {
  const product = {
    title: "سويت شيرت",
    price: 400,
    options: [{ name: "Color", values: "black, white" }],
    variants: [
      { option1Name: "Color", option1Value: "black", variantId: "v1", price: "400", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "Black ", variantId: "v1b", price: "400", inventoryStatus: "IN_STOCK" },
      { option1Name: "Title", option1Value: "Default Title", variantId: "v2", price: "400", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "white", variantId: "v3", price: "400", inventoryStatus: "IN_STOCK" },
    ],
  };
  expect(extractProductVariants(product).map((variant) => variant.color)).toEqual(["black", "white"]);

  const jsonLd = buildProductJsonLd(product, "sweatshirt", { availability: IN_STOCK });
  expect(jsonLd.variesBy).toEqual(["https://schema.org/color"]);
  expect(jsonLd.hasVariant.map((variant) => variant.color)).toEqual(["black", "white"]);
});

it("falls back to the product's legacy stock only when a variant has no real status yet", () => {
  const base = {
    title: "جاكيت",
    price: 900,
    options: [{ name: "Color", values: "navy, olive" }],
    quantity: 5,
  };
  const variants = [
    { option1Name: "Color", option1Value: "navy", variantId: "v1", price: "900" },
    { option1Name: "Color", option1Value: "olive", variantId: "v2", price: "900", inventoryStatus: "NEEDS_REVIEW" },
  ];
  const withStock = buildProductJsonLd({ ...base, variants }, "jacket", { availability: IN_STOCK });
  expect(withStock.hasVariant.map((variant) => variant.offers.availability)).toEqual([IN_STOCK, IN_STOCK]);

  const withoutStock = buildProductJsonLd({ ...base, quantity: 0, variants }, "jacket", { availability: OUT_OF_STOCK });
  expect(withoutStock.hasVariant.map((variant) => variant.offers.availability)).toEqual([OUT_OF_STOCK, OUT_OF_STOCK]);
});

it("renders the ProductGroup JSON-LD on the product page for a variant product", async () => {
  mocks.kvGet.mockResolvedValueOnce({ ...bolero, collections: ["knitwear"] });
  const page = await ProductPage({
    params: Promise.resolve({ id: bolero.id }),
    searchParams: Promise.resolve({}),
  });
  const [product] = page.props.children.slice(0, 2).map((node) => JSON.parse(node.props.dangerouslySetInnerHTML.__html));

  expect(product["@type"]).toBe("ProductGroup");
  expect(product.productGroupID).toBe(bolero.id);
  expect(product.hasVariant).toHaveLength(3);
  expect(product.hasVariant[0].color).toBe("purple");
});
