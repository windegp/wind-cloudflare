import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), kv: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.auth }));
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn(async () => "fake") }));
vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminGet: mocks.get }));
vi.mock("@/lib/kv-cache", () => ({ kvDeleteManyReport: mocks.kv }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { POST } from "@/app/api/admin/product-images/route";
import { validateProductImagesPayload, productImagesFirestorePatch } from "@/lib/productImages";

const oldImages = [
  "https://media.windeg.com/products/old-1.webp",
  "https://media.windeg.com/products/old-2.webp",
  "https://ik.imagekit.io/wind/old-3.jpg",
];
const newImages = [
  "https://media.windeg.com/products/new-1.webp",
  "https://media.windeg.com/products/new-2.webp",
  "https://media.windeg.com/products/new-3.webp",
];
const payload = {
  products: [{ id: "half-zipped-sweater", images: newImages, expectedImages: oldImages }],
};
const doc = (fields = {}) => ({
  name: "projects/fake/databases/(default)/documents/products/half-zipped-sweater",
  updateTime: "2026-12-19T19:00:00Z",
  fields: {
    images: { arrayValue: { values: oldImages.map((url) => ({ stringValue: url })) } },
    colorSwatches: {
      mapValue: {
        fields: {
          burgundy: { stringValue: oldImages[0] },
          pink: { stringValue: oldImages[2] },
          plain: { stringValue: "#DDDDDD" },
        },
      },
    },
    seo: { mapValue: { fields: { handle: { stringValue: "half-zip-handle" } } } },
    categories: { arrayValue: { values: [{ stringValue: "sweaters" }, { stringValue: "/winter" }] } },
    collections: { arrayValue: { values: [{ stringValue: "new-arrivals" }] } },
    ...fields,
  },
});
// مستند مستقل لكل منتج (handle مختلف) — بيولّد مفاتيح كاش فريدة زي الواقع.
const docFor = (id) => {
  const base = doc();
  return {
    ...base,
    name: `projects/fake/databases/(default)/documents/products/${id}`,
    fields: { ...base.fields, seo: { mapValue: { fields: { handle: { stringValue: `${id}-handle` } } } } },
  };
};
const post = (body = payload) =>
  POST(new Request("https://unit.test", { method: "POST", body: JSON.stringify(body) }));
let fetchMock;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("FIREBASE_PROJECT_ID", "fake");
  mocks.auth.mockResolvedValue({ ok: true });
  mocks.get.mockResolvedValue(doc());
  mocks.kv.mockResolvedValue({ ok: true });
  fetchMock = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("safe product image swap", () => {
  it("writes only images and colorSwatches, versioned, remapping swatches by position", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(mocks.auth).toHaveBeenCalledWith(expect.anything(), "products.edit");
    expect(fetchMock).toHaveBeenCalledOnce();
    const writes = JSON.parse(fetchMock.mock.calls[0][1].body).writes;
    expect(writes).toHaveLength(1);
    expect(writes[0].updateMask.fieldPaths).toEqual(["images", "colorSwatches"]);
    expect(writes[0].currentDocument).toEqual({ updateTime: doc().updateTime });
    expect(writes[0].update.fields.images.arrayValue.values.map((v) => v.stringValue)).toEqual(newImages);
    const swatches = writes[0].update.fields.colorSwatches.mapValue.fields;
    expect(swatches.burgundy.stringValue).toBe(newImages[0]);
    expect(swatches.pink.stringValue).toBe(newImages[2]);
    expect(swatches.plain.stringValue).toBe("#DDDDDD");
    expect(await res.json()).toMatchObject({ success: true, cacheCleared: true });
    const keys = mocks.kv.mock.calls[0][0];
    expect(keys).toEqual(expect.arrayContaining([
      "product_half-zipped-sweater", "product_stats_half-zip-handle",
      "homepage_data_v1", "sitemap_v2",
      "fb_catalog_xml_v10", "google_catalog_xml_v3",
      "catpage_v2:sweaters", "relcol_v2:sweaters", "relcol_v2:/sweaters",
      "catpage_v2:winter", "collection_winter",
      "catpage_v2:new-arrivals", "collection_new-arrivals",
    ]));
    expect(mocks.revalidate.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining([
      "/", "/sitemap.xml", "/products/half-zip-handle",
      "/collections/sweaters", "/collections/winter", "/collections/new-arrivals",
    ]));
    expect(mocks.revalidate).not.toHaveBeenCalledWith("/products/half-zipped-sweater");
  });

  it("refuses when current images differ from expected, without writing", async () => {
    mocks.get.mockResolvedValue(doc({
      images: { arrayValue: { values: [{ stringValue: oldImages[0] }] } },
    }));
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "images_changed:half-zipped-sweater" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.kv).not.toHaveBeenCalled();
  });

  it("reports a concurrent document change as 409 without clearing caches", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 }),
    );
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "product_changed" });
    expect(mocks.kv).not.toHaveBeenCalled();
  });

  it("rejects missing products and unauthorized callers without writing", async () => {
    mocks.get.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    mocks.auth.mockResolvedValue({ ok: false, status: 403, reason: "forbidden" });
    expect((await post()).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears cache keys in bounded batches for a large batch of products", async () => {
    mocks.get.mockImplementation(async (_collection, id) => docFor(id));
    const many = Array.from({ length: 80 }, (_, i) => ({
      id: `product-${i}`,
      images: newImages,
      expectedImages: oldImages,
    }));
    const res = await post({ products: many });
    expect(res.status).toBe(200);
    // 80 منتج = أكتر من 1000 مفتاح، فممنوع نداء واحد بكل المفاتيح.
    expect(mocks.kv.mock.calls.length).toBeGreaterThan(1);
    for (const [keys] of mocks.kv.mock.calls) {
      expect(Array.isArray(keys)).toBe(true);
      expect(keys.length).toBeLessThanOrEqual(150);
    }
    const all = new Set(mocks.kv.mock.calls.flatMap(([keys]) => keys));
    expect(all.has("product_product-0")).toBe(true);
    expect(all.has("product_product-79")).toBe(true);
    expect(all.has("fb_catalog_xml_v10")).toBe(true);
    expect(all.has("google_catalog_xml_v3")).toBe(true);
    expect(all.size).toBeGreaterThan(150);
    expect(await res.json()).toMatchObject({ success: true, cacheCleared: true });
  });

  it("keeps clearing the remaining batches when one fails, and reports cacheCleared:false", async () => {
    mocks.kv.mockResolvedValueOnce({ ok: false, failed: ["product_product-0"] }).mockResolvedValue({ ok: true });
    mocks.get.mockImplementation(async (_collection, id) => docFor(id));
    const many = Array.from({ length: 80 }, (_, i) => ({
      id: `product-${i}`,
      images: newImages,
      expectedImages: oldImages,
    }));
    const res = await post({ products: many });
    expect(res.status).toBe(200);
    const calls = mocks.kv.mock.calls.length;
    expect(calls).toBeGreaterThan(1);
    // كل الدفعات اتنفذت رغم فشل الأولى.
    const all = new Set(mocks.kv.mock.calls.flatMap(([keys]) => keys));
    expect(all.has("product_product-79")).toBe(true);
    expect(await res.json()).toMatchObject({ success: true, cacheCleared: false });
  });

  it("does not abort the batch when a cache delete throws", async () => {
    mocks.kv.mockRejectedValueOnce(new Error("kv down")).mockResolvedValue({ ok: true });
    mocks.get.mockImplementation(async (_collection, id) => docFor(id));
    const many = Array.from({ length: 80 }, (_, i) => ({
      id: `product-${i}`,
      images: newImages,
      expectedImages: oldImages,
    }));
    const res = await post({ products: many });
    expect(res.status).toBe(200);
    expect(mocks.kv.mock.calls.length).toBeGreaterThan(1);
    expect(await res.json()).toMatchObject({ success: true, cacheCleared: false });
  });

  it("honours an explicit swatch override only for existing keys", async () => {
    const res = await post({
      products: [{
        id: "half-zipped-sweater",
        images: newImages,
        expectedImages: oldImages,
        colorSwatches: { burgundy: newImages[1] },
      }],
    });
    expect(res.status).toBe(200);
    const writes = JSON.parse(fetchMock.mock.calls[0][1].body).writes;
    expect(writes[0].update.fields.colorSwatches.mapValue.fields.burgundy.stringValue).toBe(newImages[1]);

    const bad = await post({
      products: [{
        id: "half-zipped-sweater",
        images: newImages,
        expectedImages: oldImages,
        colorSwatches: { unknown: newImages[1] },
      }],
    });
    expect(bad.status).toBe(409);
  });
});

describe("payload validation", () => {
  it("rejects foreign hosts, count mismatches, duplicates and empty lists", () => {
    const base = payload.products[0];
    expect(validateProductImagesPayload({ products: [{ ...base, images: ["https://evil.example/x.webp", ...newImages.slice(1)] }] }).error)
      .toBe("invalid_images:half-zipped-sweater");
    expect(validateProductImagesPayload({ products: [{ ...base, images: newImages.slice(0, 2) }] }).error)
      .toBe("image_count_mismatch:half-zipped-sweater");
    expect(validateProductImagesPayload({ products: [base, base] }).error).toBe("invalid_product_id");
    expect(validateProductImagesPayload({ products: [] }).error).toBe("invalid_products");
    expect(validateProductImagesPayload(null).error).toBe("invalid_payload");
  });

  it("omits colorSwatches from the patch when the product has none", () => {
    const patch = productImagesFirestorePatch(
      { id: "x", images: newImages, expectedImages: oldImages },
      { images: doc().fields.images },
    );
    expect(patch.fieldPaths).toEqual(["images"]);
  });
});
