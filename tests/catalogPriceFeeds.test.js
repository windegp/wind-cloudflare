import { afterEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";

vi.mock("@/lib/kv-cache", () => ({ getKV: async () => null }));
import { GET as meta } from "@/app/api/fb-catalog/route";
import { GET as google } from "@/app/api/google-catalog/route";
import { GET as tiktok } from "@/app/api/tiktok-catalog/route";

const field = (value) => Array.isArray(value) ? { arrayValue: { values: value.map(field) } }
  : typeof value === "object" ? { mapValue: { fields: fields(value) } }
  : typeof value === "number" ? { integerValue: String(value) } : { stringValue: value };
const fields = (value) => Object.fromEntries(Object.entries(value).map(([key, v]) => [key, field(v)]));
const row = (id, data) => ({ document: { name: `projects/test/databases/(default)/documents/products/${id}`, fields: fields({
  title: id, description: "Fixture", status: "Active", images: ["https://example.com/product.jpg"], ...data,
}) } });
const variant = (price, extras = {}) => ({ option1Name: "Color", option1Value: "Blue", price, inventoryStatus: "IN_STOCK", ...extras });
const read = async (get, rows) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(rows)));
  const response = await get();
  expect(response.status).toBe(200);
  return [...new JSDOM(await response.text(), { contentType: "text/xml" }).window.document.querySelectorAll("item")];
};
const tag = (item, name) => item.getElementsByTagName(`g:${name}`)[0]?.textContent;
afterEach(() => vi.unstubAllGlobals());

it.each([["Meta", meta], ["Google", google], ["TikTok", tiktok]])("%s prices each emitted row and keeps products with only a valid variant price", async (_, get) => {
  const items = await read(get, [
    row("variant-only", { variants: [variant("0"), variant(375), variant("Infinity", { option1Value: "Red" })] }),
    row("size-only", { variants: [variant("415", { option1Name: "Size", option1Value: "M" })] }),
    row("base-only", { price: "200" }),
    row("unpriced", { variants: [variant("oops"), variant("0", { option1Value: "Green" })] }),
    row("negative", { price: "-10" }),
    row("infinite", { price: "Infinity" }),
  ]);
  expect(items.map((item) => tag(item, "price"))).toEqual(["375.00 EGP", "415.00 EGP", "200.00 EGP"]);
  expect(items.map((item) => tag(item, "title"))[0]).toMatch(/^variant-only/);
});

it("Google distinguishes an explicit MPN and GTIN from an internal SKU", async () => {
  const items = await read(google, [
    row("sku-only", { price: "250", sku: "INTERNAL-01", variants: [variant("240", { sku: "INTERNAL-01-B" })] }),
    row("real-mpn", { price: "250", variants: [variant("240", { mpn: "MAKER-01" })] }),
    row("real-gtin", { price: "250", gtin: "4006381333931", sku: "INTERNAL-02" }),
  ]);
  expect(tag(items[0], "mpn")).toBeUndefined();
  expect(tag(items[0], "identifier_exists")).toBe("no");
  expect(tag(items[1], "mpn")).toBe("MAKER-01");
  expect(tag(items[1], "identifier_exists")).toBeUndefined();
  expect(tag(items[2], "gtin")).toBe("4006381333931");
  expect(tag(items[2], "identifier_exists")).toBeUndefined();
});
