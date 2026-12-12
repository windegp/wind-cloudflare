import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kvGet: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/firebase-edge", () => ({ getEdgeDb: () => ({}) }));
vi.mock("@/lib/kv-cache", () => ({ kvGet: mocks.kvGet, kvSet: vi.fn() }));
vi.mock("@/lib/getSiteSettingsServer", () => ({ getSiteSettingsServer: async () => null }));
vi.mock("@/lib/getProductStatsServer", () => ({ getProductStatsServer: async () => null }));
vi.mock("@/app/products/[id]/ProductView", () => ({ default: () => null }));

import ProductPage from "@/app/products/[id]/page";
import { CONTACT_INFO } from "@/lib/contactInfo";
import { buildMerchantReturnPolicyJsonLd, buildOrganizationJsonLd, buildProductBreadcrumbJsonLd } from "@/lib/seo-helpers";

it("puts the store-wide return policy and public contact details on OnlineStore", () => {
  const store = buildOrganizationJsonLd();
  expect(store.telephone).toBe(CONTACT_INFO.phone.href.slice(4));
  expect(store.sameAs).toEqual([CONTACT_INFO.facebook.href, CONTACT_INFO.instagram.href]);
  expect(store.address).toEqual({
    "@type": "PostalAddress", streetAddress: "Villa 27, Samira Moussa Street, Fifth District",
    addressLocality: "El Obour", addressRegion: "Cairo Governorate", addressCountry: "EG",
  });
  expect(store.hasMerchantReturnPolicy).toMatchObject({ "@type": "MerchantReturnPolicy", merchantReturnDays: 14 });
  expect(buildMerchantReturnPolicyJsonLd({ returnPolicy: { merchantReturnDays: 30 } }).merchantReturnDays).toBe(30);
});

it("renders a Product with a SKU, no Offer policy override, and a three-item breadcrumb", async () => {
  mocks.kvGet.mockResolvedValueOnce({ id: "bolero", title: "Bolero", sku: "SKU-27", collections: ["knitwear"] });
  const page = await ProductPage({ params: Promise.resolve({ id: "bolero" }), searchParams: Promise.resolve({ cat: "sale" }) });
  const [product, breadcrumb] = page.props.children.slice(0, 2).map((node) => JSON.parse(node.props.dangerouslySetInnerHTML.__html));
  expect(product.sku).toBe("SKU-27");
  expect(product.offers).toHaveProperty("shippingDetails");
  expect(product.offers).not.toHaveProperty("hasMerchantReturnPolicy");
  expect(breadcrumb.itemListElement.map(({ name, item }) => [name, item])).toEqual([
    ["WIND Shopping", "https://windeg.com"],
    ["Knitwear", "https://windeg.com/collections/knitwear"],
    ["Bolero", "https://windeg.com/products/bolero"],
  ]);
});

it("uses the browsing category only when there is no valid saved collection", () => {
  expect(buildProductBreadcrumbJsonLd({ title: "Bolero" }, "bolero", "sale").itemListElement[1].item)
    .toBe("https://windeg.com/collections/sale");
  expect(buildProductBreadcrumbJsonLd({ title: "Bolero" }, "bolero", "../admin").itemListElement).toHaveLength(2);
});
