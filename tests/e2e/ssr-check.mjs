import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const [baseUrl = "http://localhost:8787", slug = "shop-all"] = process.argv.slice(2);
const get = (path) => fetch(new URL(path, baseUrl), {
  headers: { "User-Agent": "Googlebot" },
  signal: AbortSignal.timeout(25_000),
});
const valid = await get(`/collections/${encodeURIComponent(slug)}`);
assert.equal(valid.status, 200);
const html = await valid.text();
// JSDOM does not execute scripts unless explicitly enabled.
const { document } = new JSDOM(html).window;
const links = [...document.querySelectorAll('a[href^="/products/"]:has(h3)')];
assert.ok(new Set(links.map((link) => link.getAttribute("href"))).size >= 12,
  `Expected 12 distinct linked product titles in HTML, got ${links.length}`);
assert.equal(document.querySelectorAll("h1").length, 1);
const structuredData = [...document.querySelectorAll('script[type="application/ld+json"]')]
  .map((node) => JSON.parse(node.textContent));
const collection = structuredData.find((entry) => entry["@type"] === "CollectionPage");
assert.equal(collection?.mainEntity?.["@type"], "ItemList");
assert.equal(collection.mainEntity.itemListElement.length, 12);
const bad = await get("/collections/definitely-not-a-real-wind-category-20261212");
assert.equal(bad.status, 404);
await bad.body?.cancel();
console.log(`${slug}: ${links.length} linked product titles, 1 h1, 12 ItemList entries; unknown collection: HTTP 404`);
