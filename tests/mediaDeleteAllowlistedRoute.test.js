// Route tests for POST /api/admin/media/delete-allowlisted.
// Firestore + R2 + auth are mocked; nothing real is read or deleted.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminListAll: vi.fn(),
  firestoreAdminSet: vi.fn(),
  getCloudflareContext: vi.fn(),
  bucket: { get: vi.fn(), put: vi.fn(), head: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminListAll: mocks.firestoreAdminListAll,
  firestoreAdminSet: mocks.firestoreAdminSet,
}));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: mocks.getCloudflareContext,
}));

import { POST } from "@/app/api/admin/media/delete-allowlisted/route";

const OLD = "https://media.windeg.com/products/old-name_abc.jpg";
const FREE = "https://media.windeg.com/products/free.jpg";
const doc = (collection, id, fields = {}) => ({
  name: `projects/p/databases/(default)/documents/${collection}/${id}`,
  fields,
});
const post = (body) => POST(new Request(
  "https://windeg.com/api/admin/media/delete-allowlisted",
  { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body) },
));
const execute = (entries) => post({
  entries, dryRun: false, confirm: "DELETE_OLD_PRODUCT_IMAGES",
});

// Default scan: product p1 exists, nothing references the entries.
function mockScan(extra = {}) {
  mocks.firestoreAdminListAll.mockImplementation(async (collection) => ({
    documents: extra[collection] ||
      (collection === "products" ? [doc("products", "p1")] : []),
    truncated: false,
  }));
}

describe("/api/admin/media/delete-allowlisted", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAdminPermission.mockResolvedValue(
      { ok: true, uid: "staff-1", status: 200 });
    mocks.firestoreAdminSet.mockResolvedValue({});
    mocks.getCloudflareContext.mockResolvedValue(
      { env: { WIND_MEDIA: mocks.bucket } });
    mocks.bucket.get.mockResolvedValue({
      body: "bytes", size: 5, httpMetadata: { contentType: "image/jpeg" },
      customMetadata: {},
    });
    mocks.bucket.put.mockResolvedValue({});
    mocks.bucket.head.mockResolvedValue({ size: 5 });
    mocks.bucket.delete.mockResolvedValue(undefined);
    mockScan();
  });

  it("rejects unauthenticated requests without scanning or deleting", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(
      { ok: false, reason: "missing_bearer_token", status: 401 });
    expect((await post({ entries: [{ productId: "p1", oldUrl: OLD }] })).status).toBe(401);
    expect(mocks.firestoreAdminListAll).not.toHaveBeenCalled();
    expect(mocks.bucket.delete).not.toHaveBeenCalled();
  });

  it("dry-run scans Orders/Reviews and skips a file referenced by an old order", async () => {
    mockScan({
      Orders: [doc("Orders", "WIND-1", {
        lineItems: { arrayValue: { values: [
          { mapValue: { fields: { image: { stringValue: OLD } } } },
        ] } },
      })],
    });
    const res = await post({ entries: [{ productId: "p1", oldUrl: OLD }] });
    const body = await res.json();
    expect(body.plan[0]).toMatchObject({
      action: "skipped", reason: "media_still_referenced",
      referencedBy: ["Orders/WIND-1"],
    });
    const scanned = mocks.firestoreAdminListAll.mock.calls.map((c) => c[0]);
    expect(scanned).toEqual(expect.arrayContaining(
      ["Orders", "Reviews", "offers", "notifications"]));
    const ordersCall = mocks.firestoreAdminListAll.mock.calls
      .find((c) => c[0] === "Orders");
    expect(ordersCall[1].maxPages * 300).toBeGreaterThan(3000);
    expect(mocks.bucket.delete).not.toHaveBeenCalled();
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("archives a verified copy before deleting, and closes the audit", async () => {
    const res = await execute([{ productId: "p1", oldUrl: FREE }]);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, failures: 0 });
    expect(body.results[0].action).toBe("deleted");
    expect(body.results[0].archiveKey).toBe(
      `archive/media-deletion/${body.auditId}/products/free.jpg`);
    // Archive put strictly before delete of the original.
    expect(mocks.bucket.put.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.bucket.delete.mock.invocationCallOrder[0]);
    expect(mocks.bucket.put).toHaveBeenCalledWith(
      body.results[0].archiveKey, "bytes", expect.anything());
    expect(mocks.bucket.delete).toHaveBeenCalledWith("products/free.jpg");
    const auditWrites = mocks.firestoreAdminSet.mock.calls
      .filter((c) => c[0] === "mediaDeletionAudit").map((c) => c[2].status);
    expect(auditWrites).toEqual(["started", "finished"]);
  });

  it("does not delete when the archive copy cannot be verified", async () => {
    mocks.bucket.head.mockResolvedValue({ size: 999 });
    const body = await (await execute([{ productId: "p1", oldUrl: FREE }])).json();
    expect(body.success).toBe(false);
    expect(body.results[0].action).toBe("failed");
    expect(mocks.bucket.delete).not.toHaveBeenCalled();
    const lastAudit = mocks.firestoreAdminSet.mock.calls.at(-1)[2];
    expect(lastAudit.status).toBe("finished_with_failures");
  });

  it("partial failure: other files still delete, audit not left started", async () => {
    mocks.bucket.get.mockImplementation(async (key) => {
      if (key.includes("old-name")) throw new Error("r2 read boom");
      return { body: "bytes", size: 5, httpMetadata: {}, customMetadata: {} };
    });
    const body = await (await execute([
      { productId: "p1", oldUrl: OLD },
      { productId: "p1", oldUrl: FREE },
    ])).json();
    expect(body.success).toBe(false);
    expect(body.failures).toBe(1);
    expect(body.results.map((r) => r.action)).toEqual(["failed", "deleted"]);
    expect(mocks.bucket.delete).toHaveBeenCalledTimes(1);
    expect(mocks.bucket.delete).toHaveBeenCalledWith("products/free.jpg");
    const lastAudit = mocks.firestoreAdminSet.mock.calls.at(-1)[2];
    expect(lastAudit.status).toBe("finished_with_failures");
    expect(JSON.parse(lastAudit.results)).toHaveLength(2);
  });

  it("already-gone files are reported without archive or delete", async () => {
    mocks.bucket.get.mockResolvedValue(null);
    const body = await (await execute([{ productId: "p1", oldUrl: FREE }])).json();
    expect(body.results[0].action).toBe("already_gone");
    expect(mocks.bucket.put).not.toHaveBeenCalled();
    expect(mocks.bucket.delete).not.toHaveBeenCalled();
  });

  it("truncated reference scan fails closed: 500, nothing deleted", async () => {
    mocks.firestoreAdminListAll.mockImplementation(async (collection) => ({
      documents: collection === "products" ? [doc("products", "p1")] : [],
      truncated: collection === "Orders",
    }));
    const res = await execute([{ productId: "p1", oldUrl: FREE }]);
    expect(res.status).toBe(500);
    expect(mocks.bucket.delete).not.toHaveBeenCalled();
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("execution blow-up closes the audit as failed, not started", async () => {
    mocks.getCloudflareContext.mockRejectedValue(new Error("no context"));
    const res = await execute([{ productId: "p1", oldUrl: FREE }]);
    expect(res.status).toBe(500);
    const statuses = mocks.firestoreAdminSet.mock.calls.map((c) => c[2].status);
    expect(statuses).toEqual(["started", "failed"]);
  });
});
