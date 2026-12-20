import { describe, expect, it } from "vitest";
import { compile, match } from "next/dist/compiled/path-to-regexp";
import nextConfig from "../next.config.mjs";

// بنختبر ملف الإعداد الحقيقي نفسه (مش نسخة منه) عشان القواعد اللي بتتنشر
// هي بالظبط اللي بتتختبر. المطابقة بـpath-to-regexp اللي Next بيستخدمها.
const allRules = () => nextConfig.redirects();

function firstMatch(rules, pathname) {
  for (const rule of rules) {
    const result = match(rule.source, { decode: decodeURIComponent })(pathname);
    if (result) return { rule, params: result.params };
  }
  return null;
}

function resolve(rule, params) {
  return compile(rule.destination)(params);
}

describe("legacy permanent redirects", () => {
  it("marks every redirect permanent (308/301, not temporary)", async () => {
    const rules = await allRules();
    expect(rules.length).toBeGreaterThanOrEqual(5);
    for (const rule of rules) {
      expect(rule.permanent).toBe(true);
      expect(rule.statusCode).toBeUndefined();
    }
  });

  it("sends /collections/<collection>/products/<handle> to the product page", async () => {
    const rules = await allRules();
    const cases = [
      ["/collections/new-arrivals/products/cloudy-melton-hoodie", "cloudy-melton-hoodie"],
      ["/collections/shop-all/products/half-zipped-sweater", "half-zipped-sweater"],
      ["/collections/women's-winter-collection/products/panelled-zip-sweater", "panelled-zip-sweater"],
      ["/collections/womens-pullovers-sweaters/products/v-neck-stripe-pullover", "v-neck-stripe-pullover"],
    ];
    for (const [from, handle] of cases) {
      const hit = firstMatch(rules, from);
      expect(hit, from).not.toBeNull();
      expect(hit.rule.source).toBe("/collections/:collection/products/:handle");
      expect(hit.params.handle).toBe(handle);
      expect(resolve(hit.rule, hit.params)).toBe(`/products/${handle}`);
    }
  });

  it("sends the bare legacy collection links to /collections/<slug>", async () => {
    const rules = await allRules();
    for (const from of ["/new-arrivals", "/women's-winter-collection", "/women%27s-winter-collection"]) {
      const hit = firstMatch(rules, from);
      expect(hit, from).not.toBeNull();
      expect(hit.rule.destination).toBe("/collections/:slug");
      expect(resolve(hit.rule, hit.params)).toBe(`/collections/${hit.params.slug}`);
    }
    expect(resolve(...Object.values(firstMatch(rules, "/new-arrivals")))).toBe("/collections/new-arrivals");
  });

  it("sends /pages/terms-of-service to /policies/terms-of-service", async () => {
    const rules = await allRules();
    const hit = firstMatch(rules, "/pages/terms-of-service");
    expect(hit).not.toBeNull();
    expect(resolve(hit.rule, hit.params)).toBe("/policies/terms-of-service");
  });

  it("keeps the older redirects working", async () => {
    const rules = await allRules();
    expect(resolve(...Object.values(firstMatch(rules, "/collections/all")))).toBe("/collections/shop-all");
    expect(resolve(...Object.values(firstMatch(rules, "/product/cloudy-melton-hoodie")))).toBe(
      "/products/cloudy-melton-hoodie",
    );
  });

  it("leaves every live route alone", async () => {
    const rules = await allRules();
    const livePaths = [
      "/",
      "/products/cloudy-melton-hoodie",
      "/products/half-zipped-sweater",
      "/collections/new-arrivals",
      "/collections/shop-all",
      "/collections/women's-winter-collection",
      "/checkout",
      "/thank-you",
      "/track-order",
      "/contact-us",
      "/policies/terms-of-service",
      "/policies/refund-policy",
      "/admin/products",
      "/api/site-settings",
      "/guides/how-to-measure",
    ];
    for (const pathname of livePaths) {
      expect(firstMatch(rules, pathname), pathname).toBeNull();
    }
  });

  it("does not turn other /pages/* or other bare slugs into redirects", async () => {
    const rules = await allRules();
    for (const pathname of ["/pages/about-us", "/pages/contact", "/about-us", "/sale", "/shop"]) {
      expect(firstMatch(rules, pathname), pathname).toBeNull();
    }
  });
});
