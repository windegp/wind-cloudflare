import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kvGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: vi.fn() }));
vi.mock("@/lib/getSiteSettingsServer", () => ({ getSiteSettingsServer: async () => null }));
vi.mock("@/lib/getProductStatsServer", () => ({ getProductStatsServer: async () => null }));
vi.mock("@/app/products/[id]/ProductView", () => ({ default: () => null }));

import ProductPage from "@/app/products/[id]/page";
import { buildMerchantReturnPolicyJsonLd, buildProductJsonLd, buildShippingDetailsJsonLd } from "@/lib/seo-helpers";
import { extractProductVariants, resolveRequestedColor } from "@/lib/variantOptions";

// الصفحة بترجّع <Suspense fallback={skeleton}><ProductPageContent/></Suspense>،
// فبنفكّ الـSuspense عشان نفحص نفس شجرة المحتوى اللي بتترندر.
const renderProductPage = async (args) => {
  const page = await ProductPage(args);
  const content = page.props.children;
  return content.type(content.props);
};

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
    url: "https://windeg.com/products/classic-long-bolero?color=purple",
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

it("gives every colour variant its own preselectable ?color= URL", () => {
  const jsonLd = buildProductJsonLd(bolero, bolero.id, { availability: IN_STOCK });

  expect(jsonLd.hasVariant.map((variant) => variant.offers.url)).toEqual([
    "https://windeg.com/products/classic-long-bolero?color=purple",
    "https://windeg.com/products/classic-long-bolero?color=olive",
    "https://windeg.com/products/classic-long-bolero?color=burgundy",
  ]);
  // كل رابط لازم يرجع لنفس لون الـ variant اللي هو بيتكلم عنه، بنفس دالة
  // الصفحة اللي بتحلّ الباراميتر — مش بتخمين من اسم اللون.
  for (const variant of jsonLd.hasVariant) {
    const requested = new URL(variant.offers.url).searchParams.get("color");
    expect(resolveRequestedColor(bolero, requested)).toBe(variant.color);
  }
});

it("encodes the colour in the URL and never puts the size there", () => {
  const product = {
    id: "cardigan",
    title: "كارديجان",
    price: 795,
    options: [
      { name: "Color", values: "أزرق جينز, beige" },
      { name: "Size", values: "M, L" },
    ],
    variants: [
      { option1Name: "Color", option1Value: "أزرق جينز", option2Name: "Size", option2Value: "M", variantId: "v1", price: "795", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "beige", option2Name: "Size", option2Value: "L", variantId: "v2", price: "795", inventoryStatus: "IN_STOCK" },
    ],
  };

  const jsonLd = buildProductJsonLd(product, "cardigan", { availability: IN_STOCK });

  expect(jsonLd.variesBy).toEqual(["https://schema.org/color", "https://schema.org/size"]);
  expect(jsonLd.hasVariant.map((variant) => variant.offers.url)).toEqual([
    "https://windeg.com/products/cardigan?color=%D8%A3%D8%B2%D8%B1%D9%82%20%D8%AC%D9%8A%D9%86%D8%B2",
    "https://windeg.com/products/cardigan?color=beige",
  ]);
  // اللون العربي بيرجع زي ما هو بعد فك الترميز، والمقاس مش موجود في أي رابط.
  for (const variant of jsonLd.hasVariant) {
    const requested = new URL(variant.offers.url).searchParams.get("color");
    expect(resolveRequestedColor(product, requested)).toBe(variant.color);
    expect(variant.offers.url).not.toMatch(/[?&]size=/);
  }
});

it("keeps the bare product URL when the product varies by size only", () => {
  const product = {
    id: "shorts",
    title: "شورت",
    price: 450,
    options: [{ name: "Size", values: "M, L, XL" }],
    variants: [
      { option1Name: "Size", option1Value: "M", variantId: "s1", price: "450", inventoryStatus: "IN_STOCK" },
      { option1Name: "Size", option1Value: "L", variantId: "s2", price: "450", inventoryStatus: "IN_STOCK" },
      { option1Name: "Size", option1Value: "XL", variantId: "s3", price: "450", inventoryStatus: "IN_STOCK" },
    ],
  };

  const jsonLd = buildProductJsonLd(product, "shorts", { availability: IN_STOCK });

  expect(jsonLd["@type"]).toBe("ProductGroup");
  expect(jsonLd.variesBy).toEqual(["https://schema.org/size"]);
  expect(jsonLd.hasVariant.map((variant) => variant.offers.url)).toEqual([
    "https://windeg.com/products/shorts",
    "https://windeg.com/products/shorts",
    "https://windeg.com/products/shorts",
  ]);
});

it("keeps the bare URL for a variant with no colour, or a colour the page cannot preselect", () => {
  const product = {
    id: "mixed",
    title: "منتج",
    price: 500,
    options: [{ name: "Color", values: "red, blue" }],
    variants: [
      { option1Name: "Color", option1Value: "red", variantId: "v1", price: "500", inventoryStatus: "IN_STOCK" },
      // لون مش من ألوان المنتج: الصفحة بترجع لأول لون، فالرابط يفضل زي ما هو.
      { option1Name: "Color", option1Value: "green", variantId: "v2", price: "500", inventoryStatus: "IN_STOCK" },
      // variant بلا لون خالص: مفيش حاجة تتحط في ?color=.
      { option1Name: "Size", option1Value: "M", variantId: "v3", price: "500", inventoryStatus: "IN_STOCK" },
    ],
  };

  const jsonLd = buildProductJsonLd(product, "mixed", { availability: IN_STOCK });

  expect(jsonLd.hasVariant.map((variant) => variant.color)).toEqual(["red", "green", undefined]);
  expect(jsonLd.hasVariant.map((variant) => variant.offers.url)).toEqual([
    "https://windeg.com/products/mixed?color=red",
    "https://windeg.com/products/mixed",
    "https://windeg.com/products/mixed",
  ]);
});

it("leaves every other structured-data field exactly as it was, and keeps offers off the group", () => {
  const shippingDetails = buildShippingDetailsJsonLd({ promotions: { shippingCost: 70 } });
  const grouped = buildProductJsonLd(
    { ...bolero, sku: "SKU-27", description: "<p>بوليرو تريكو</p>", seo: { description: "" } },
    bolero.id,
    { availability: IN_STOCK, shippingDetails, stats: { rating: 4.8, count: 12 }, category: { cleanName: "Knitwear" } },
  );

  expect(grouped["@context"]).toBe("https://schema.org");
  expect(grouped.name).toBe("بوليرو كلاسيك طويل");
  expect(grouped.sku).toBe("SKU-27");
  expect(grouped.brand).toEqual({ "@type": "Brand", name: "WIND" });
  expect(grouped.description).toBe("بوليرو تريكو");
  expect(grouped.category).toBe("Knitwear");
  expect(grouped.material).toBe("تريكو");
  expect(grouped.image).toEqual(bolero.images);
  expect(grouped.aggregateRating).toEqual({
    "@type": "AggregateRating",
    ratingValue: 4.8,
    reviewCount: 12,
    bestRating: 5,
    worstRating: 1,
  });
  // Google بتعرّف خصائص ProductGroup من غير offers؛ الـ Offer مكانه كل variant.
  expect(grouped).not.toHaveProperty("offers");
  expect(grouped.hasVariant.every((variant) => variant.offers.price > 0)).toBe(true);
  expect(grouped.hasVariant[0].offers.shippingDetails).toEqual(shippingDetails);

  // المنتج العادي (بلا تعدد) بيفضل بنفس الـ offers بالحرف.
  const plain = buildProductJsonLd(
    { title: "بلوفر", price: 480, sku: "SKU-9", images: ["https://example.com/1.jpg"], description: "وصف" },
    "pullover",
    { availability: IN_STOCK, shippingDetails, stats: { rating: 4.8, count: 12 }, category: { cleanName: "Knitwear" } },
  );
  expect(plain["@type"]).toBe("Product");
  expect(plain.offers).toEqual({
    "@type": "Offer",
    url: "https://windeg.com/products/pullover",
    priceCurrency: "EGP",
    price: 480,
    availability: IN_STOCK,
    itemCondition: "https://schema.org/NewCondition",
    seller: { "@id": "https://windeg.com/#store" },
    shippingDetails,
  });
  expect(plain.offers).not.toHaveProperty("hasMerchantReturnPolicy");
});

it("never publishes a variant without an offer", () => {
  const product = {
    title: "طقم",
    price: 0,
    options: [{ name: "Color", values: "red, blue" }],
    variants: [
      { option1Name: "Color", option1Value: "red", variantId: "v1", price: "", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "blue", variantId: "v2", price: "", inventoryStatus: "IN_STOCK" },
    ],
  };
  // لا سعر للمنتج ولا للتركيبات: تفضل Product عادي من غير hasVariant ومن غير offers.
  const noPrice = buildProductJsonLd(product, "set", { availability: IN_STOCK });
  expect(noPrice["@type"]).toBe("Product");
  expect(noPrice).not.toHaveProperty("hasVariant");
  expect(noPrice).not.toHaveProperty("offers");
  expect(noPrice).not.toHaveProperty("color");

  // سعر المنتج موجود والتركيبة سعرها فاضي: التركيبة بتاخد سعر المنتج.
  const priced = buildProductJsonLd({ ...product, price: 700 }, "set", { availability: IN_STOCK });
  expect(priced.hasVariant.map((variant) => variant.offers.price)).toEqual([700, 700]);

  // تركيبة بسعرها وتركيبة بلا سعر ولا سعر للمنتج: اللي بلا سعر بتتشال.
  const mixed = buildProductJsonLd({
    ...product,
    variants: [
      { option1Name: "Color", option1Value: "red", variantId: "v1", price: "650", inventoryStatus: "IN_STOCK" },
      { option1Name: "Color", option1Value: "blue", variantId: "v2", price: "", inventoryStatus: "IN_STOCK" },
    ],
  }, "set", { availability: IN_STOCK });
  expect(mixed.hasVariant).toHaveLength(1);
  expect(mixed.hasVariant[0].color).toBe("red");
  expect(mixed.hasVariant[0].offers.price).toBe(650);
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
  const page = await renderProductPage({
    params: Promise.resolve({ id: bolero.id }),
    searchParams: Promise.resolve({}),
  });
  const [product] = page.props.children.slice(0, 2).map((node) => JSON.parse(node.props.dangerouslySetInnerHTML.__html));

  expect(product["@type"]).toBe("ProductGroup");
  expect(product.productGroupID).toBe(bolero.id);
  expect(product.hasVariant).toHaveLength(3);
  expect(product.hasVariant[0].color).toBe("purple");
  // سياسة الاسترجاع بتوصل لكل Offer على الصفحة الحقيقية، بنفس قيم المتجر.
  expect(product.hasVariant[0].offers.hasMerchantReturnPolicy).toEqual(
    buildMerchantReturnPolicyJsonLd(null),
  );
});

it("repeats the store return policy inside every Offer, on variants and on a plain Product", () => {
  const returnPolicy = buildMerchantReturnPolicyJsonLd({ returnPolicy: { merchantReturnDays: 14 } });

  const grouped = buildProductJsonLd(bolero, bolero.id, { availability: IN_STOCK, returnPolicy });
  expect(grouped).not.toHaveProperty("offers");
  expect(grouped.hasVariant).toHaveLength(3);
  for (const variant of grouped.hasVariant) {
    expect(variant.offers.hasMerchantReturnPolicy).toEqual(returnPolicy);
  }

  const plain = buildProductJsonLd(
    { title: "بلوفر", price: 480, images: ["https://example.com/1.jpg"] },
    "pullover",
    { availability: IN_STOCK, returnPolicy },
  );
  expect(plain.offers.hasMerchantReturnPolicy).toEqual({
    "@type": "MerchantReturnPolicy",
    applicableCountry: "EG",
    returnPolicyCountry: "EG",
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: 14,
    returnMethod: "https://schema.org/ReturnByMail",
    returnFees: "https://schema.org/ReturnShippingFees",
    itemDefectReturnFees: "https://schema.org/FreeReturn",
    customerRemorseReturnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
  });

  // من غير تمرير السياسة، الـ offers تفضل زي ما كانت — مفيش حقل فاضي أو ناقص.
  const bare = buildProductJsonLd({ title: "بلوفر", price: 480 }, "pullover", { availability: IN_STOCK });
  expect(bare.offers).not.toHaveProperty("hasMerchantReturnPolicy");
});

it("gives every variant its own description from the product copy, not just the parent", () => {
  const product = {
    ...bolero,
    description: "<p>بوليرو تريكو ناعم بقصة كلاسيكية وأزرار أمامية.</p>",
    seo: { description: "" },
  };
  const jsonLd = buildProductJsonLd(product, product.id, { availability: IN_STOCK });

  const descriptions = jsonLd.hasVariant.map((variant) => variant.description);
  expect(descriptions.every(Boolean)).toBe(true);
  // كل تركيبة وصف مختلف (اللون جوّاه) بدل نفس نص الأب على الكل.
  expect(new Set(descriptions).size).toBe(3);
  expect(descriptions[0]).toContain("purple");
  expect(descriptions[1]).toContain("olive");
});
