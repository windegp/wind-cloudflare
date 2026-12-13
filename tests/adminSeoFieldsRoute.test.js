import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), list: vi.fn(), kv: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.auth }));
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn(async () => "fake") }));
vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminGet: mocks.get, firestoreAdminListAll: mocks.list }));
vi.mock("@/lib/kv-cache", () => ({ kvDeleteManyReport: mocks.kv }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { POST } from "@/app/api/admin/seo-fields/route";

const product = { id: "jacket", title: "Jacket | WIND", description: "A jacket" };
const collection = { slug: "winter", title: "Winter | WIND", description: "Winter clothing", name: "Winter" };
const body = { products: [product], collections: [collection] };
const doc = (path, fields = {}) => ({
  name: `projects/fake/databases/(default)/documents/${path}`,
  updateTime: "2026-12-13T08:00:00Z",
  fields,
});
const post = (payload = body) => POST(new Request("https://unit.test", { method: "POST", body: JSON.stringify(payload) }));
let fetchMock;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("FIREBASE_PROJECT_ID", "fake");
  mocks.auth.mockResolvedValue({ ok: true });
  mocks.get.mockResolvedValue(doc("products/jacket"));
  mocks.list.mockResolvedValue({ documents: [doc("collections/actual-document", { slug: { stringValue: "/winter" } })], truncated: false });
  mocks.kv.mockResolvedValue({ ok: true });
  fetchMock = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("atomic SEO edits", () => {
  it("rejects a missing collection even when a name is supplied, without earlier writes", async () => {
    mocks.list.mockResolvedValue({ documents: [], truncated: false });
    const res = await post();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "collection_not_found:winter" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.kv).not.toHaveBeenCalled();
  });

  it("rejects a nonexistent product without writes", async () => {
    mocks.get.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks both scopes and commits only the named SEO fields in a single versioned write batch", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(mocks.auth.mock.calls.map(([, permission]) => permission)).toEqual(["products.edit", "collections.edit"]);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, request] = fetchMock.mock.calls[0];
    expect(url.endsWith("/documents:commit")).toBe(true);
    expect(JSON.parse(request.body).writes).toMatchObject([
      { update: { name: doc("products/jacket").name }, updateMask: { fieldPaths: ["seo.title", "seo.description"] }, currentDocument: { updateTime: doc("products/jacket").updateTime } },
      { update: { name: doc("collections/actual-document").name }, updateMask: { fieldPaths: ["seoTitle", "seoDescription"] }, currentDocument: { updateTime: doc("collections/actual-document").updateTime } },
    ]);
    expect(await res.json()).toMatchObject({ success: true, cacheCleared: true });
    expect(mocks.kv).toHaveBeenCalledOnce();
  });

  it("reports concurrent target change without invalidating caches", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 }));
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "seo_target_changed" });
    expect(mocks.kv).not.toHaveBeenCalled();
  });
});
