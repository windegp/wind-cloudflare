import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kvGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: vi.fn() }));
vi.mock("@/lib/getSiteSettingsServer", () => ({ getSiteSettingsServer: async () => null }));
vi.mock("@/lib/getProductStatsServer", () => ({ getProductStatsServer: async () => null }));
vi.mock("@/app/products/[id]/ProductView", () => ({ default: () => null }));

import ProductPage from "@/app/products/[id]/page";
import ProductBreadcrumb from "@/app/products/[id]/ProductBreadcrumb.jsx";

// الصفحة بترجّع <Suspense fallback={skeleton}><ProductPageContent/></Suspense>،
// فبنفكّ الـSuspense عشان نفحص نفس شجرة المحتوى اللي بتترندر.
const renderProductPage = async (args) => {
  const page = await ProductPage(args);
  const content = page.props.children;
  return content.type(content.props);
};
import { CONTACT_INFO } from "@/lib/contactInfo";
import { buildShippingDetailsJsonLd, buildCollectionJsonLd, buildMerchantReturnPolicyJsonLd, buildOrganizationJsonLd, buildProductJsonLd, buildWebSiteJsonLd, getProductBreadcrumbCategory } from "@/lib/seo-helpers";

it("puts the store-wide return policy and public contact details on OnlineStore", () => {
  const store = buildOrganizationJsonLd();
  expect(store.telephone).toBe(CONTACT_INFO.phone.href.slice(4));
  expect(store.sameAs).toEqual([CONTACT_INFO.facebook.href, CONTACT_INFO.instagram.href, CONTACT_INFO.tiktok.href]);
  expect(store.hasMerchantReturnPolicy).toMatchObject({
    itemDefectReturnFees: "https://schema.org/FreeReturn",
    customerRemorseReturnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
  });
  expect(store.address).toEqual({
    "@type": "PostalAddress", streetAddress: "Villa 27, Samira Moussa Street, Fifth District",
    addressLocality: "El Obour", addressRegion: "Cairo Governorate", addressCountry: "EG",
  });
  expect(store.hasMerchantReturnPolicy).toMatchObject({ "@type": "MerchantReturnPolicy", merchantReturnDays: 14 });
  expect(buildMerchantReturnPolicyJsonLd({ returnPolicy: { merchantReturnDays: 30 } }).merchantReturnDays).toBe(30);
});

it("renders a Product with a SKU, the store return policy inside the Offer, and a three-item breadcrumb", async () => {
  mocks.kvGet.mockResolvedValueOnce({ id: "bolero", title: "Bolero", sku: "SKU-27", price: 845, collections: ["knitwear"] });
  const page = await renderProductPage({ params: Promise.resolve({ id: "bolero" }), searchParams: Promise.resolve({}) });
  const [product, breadcrumb] = page.props.children.slice(0, 2).map((node) => JSON.parse(node.props.dangerouslySetInnerHTML.__html));
  expect(product.sku).toBe("SKU-27");
  expect(product.offers).toHaveProperty("shippingDetails");
  // سياسة الاسترجاع بتتكرر جوه الـ Offer بنفس قيم المتجر (تقرير Merchant listings).
  expect(product.offers.hasMerchantReturnPolicy).toEqual(buildMerchantReturnPolicyJsonLd(null));
  expect(breadcrumb.itemListElement.map(({ name, item }) => [name, item])).toEqual([
    ["WIND Shopping", "https://windeg.com"],
    ["Knitwear", "https://windeg.com/collections/knitwear"],
    ["Bolero", "https://windeg.com/products/bolero"],
  ]);
});

it("uses the same visible and JSON-LD crumb when the browsing category differs from the saved one", async () => {
  mocks.kvGet.mockResolvedValueOnce({ id: "knit-wide-pant", title: "Knit Wide Pant", collections: ["new-arrivals"] });
  const page = await renderProductPage({ params: Promise.resolve({ id: "knit-wide-pant" }), searchParams: Promise.resolve({ cat: "womens-pants" }) });
  const [, script, view] = page.props.children;
  const middle = JSON.parse(script.props.dangerouslySetInnerHTML.__html).itemListElement[1];
  const visible = renderToStaticMarkup(createElement(ProductBreadcrumb, {
    category: view.props.breadcrumbCategory,
    title: view.props.initialProduct.title,
  }));
  expect(middle).toMatchObject({ name: "Womens Pants", item: "https://windeg.com/collections/womens-pants" });
  expect(visible).toMatch(new RegExp(`<a[^>]+href="${new URL(middle.item).pathname}"[^>]*>${middle.name}</a>`));
});

it("falls back to the same specific saved category and rejects unsafe browsing paths", () => {
  expect(getProductBreadcrumbCategory({ collections: ["new-arrivals", "/knitwear"] }, "../admin"))
    .toEqual({ cleanName: "Knitwear", href: "/collections/knitwear" });
  expect(getProductBreadcrumbCategory({}, "../admin")).toBeNull();
});

it("links WebSite to the store and declares language", () => {
  const site = buildWebSiteJsonLd();
  expect(site.inLanguage).toBe("ar-EG");
  expect(site.publisher).toEqual({ "@id": "https://windeg.com/#store" });
  const store = buildOrganizationJsonLd();
  expect(store["@id"]).toBe("https://windeg.com/#store");
  expect(store.currenciesAccepted).toBe("EGP");
  expect(store.contactPoint).toMatchObject({ contactType: "customer service", areaServed: "EG" });
  expect(store).not.toHaveProperty("hasShippingService");
});

it("omits offers when price is not a positive number, and drops empty image/description", () => {
  const noPrice = buildProductJsonLd({ title: "X", price: 0, images: [""], description: "" }, "x", { availability: "https://schema.org/InStock" });
  expect(noPrice).not.toHaveProperty("offers");
  expect(noPrice).not.toHaveProperty("image");
  expect(noPrice).not.toHaveProperty("description");

  const priced = buildProductJsonLd(
    { title: "Y", price: "620", images: ["https://example.com/y.jpg", ""], description: "<p>وصف</p>" },
    "y",
    { availability: "https://schema.org/InStock", stats: { rating: 4.8, count: 12 }, category: { cleanName: "Knitwear" } },
  );
  expect(priced.offers.price).toBe(620);
  expect(priced.offers.seller).toEqual({ "@id": "https://windeg.com/#store" });
  expect(priced.image).toEqual(["https://example.com/y.jpg"]);
  expect(priced.description).toBe("وصف");
  expect(priced.category).toBe("Knitwear");
  expect(priced.aggregateRating).toMatchObject({ ratingValue: 4.8, reviewCount: 12, worstRating: 1 });

  const noReviews = buildProductJsonLd({ title: "Z", price: 100 }, "z", { stats: { rating: 0, count: 0 } });
  expect(noReviews).not.toHaveProperty("aggregateRating");
});

it("builds a named ItemList for collections and drops empty fields", () => {
  const page = buildCollectionJsonLd({ name: "Knitwear", description: "", image: "" }, "knitwear", [
    { handle: "bolero", title: "Bolero" },
    { id: "p2" },
    { title: "no id" },
  ]);
  expect(page).not.toHaveProperty("description");
  expect(page).not.toHaveProperty("image");
  expect(page.mainEntity.numberOfItems).toBe(2);
  expect(page.mainEntity.itemListElement[0]).toEqual({
    "@type": "ListItem", position: 1, url: "https://windeg.com/products/bolero", name: "Bolero",
  });
  expect(page.mainEntity.itemListElement[1]).not.toHaveProperty("name");
});


it("splits the 2 to 5 day promise into one handling day and 1 to 4 transit days", () => {
  const shipping = buildShippingDetailsJsonLd({ promotions: { shippingCost: 70 } });
  expect(shipping.deliveryTime).toEqual({
    "@type": "ShippingDeliveryTime",
    handlingTime: { "@type": "QuantitativeValue", minValue: 1, maxValue: 1, unitCode: "DAY" },
    transitTime: { "@type": "QuantitativeValue", minValue: 1, maxValue: 4, unitCode: "DAY" },
  });
  // الوعد المنشور ٢-٥ أيام عمل من تأكيد الطلب: جوجل بتحسب handling + transit،
  // فلازم المجموع يفضل ٢-٥ وميتعداهاش.
  const { handlingTime, transitTime } = shipping.deliveryTime;
  expect(handlingTime.minValue + transitTime.minValue).toBe(2);
  expect(handlingTime.maxValue + transitTime.maxValue).toBe(5);
  expect(shipping.shippingRate).toMatchObject({ maxValue: 70, currency: "EGP" });
});
