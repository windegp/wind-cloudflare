// يفحص جسم الطلب الفعلي المرسل إلى Firestore، لأن مخزن الاختبار الوهمي لا يراه.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: async () => "t" }));
import { firestoreAdminCommit } from "@/lib/firestoreAdmin";

const root = "projects/p/databases/(default)/documents";
let sent;
beforeEach(() => {
  process.env.FIREBASE_PROJECT_ID = "p";
  globalThis.fetch = vi.fn(async (_url, options) => { sent = JSON.parse(options.body); return new Response("{}"); });
});

describe("firestoreAdminCommit", () => {
  it("keeps document ids literal", async () => {
    await firestoreAdminCommit([
      { collection: "Orders", id: "#1001", data: { Total: 1 } },
      { collection: "Customers", id: "a+b@c.com", delete: true },
    ]);
    expect(sent.writes[0].update.name).toBe(`${root}/Orders/#1001`);
    expect(sent.writes[1].delete).toBe(`${root}/Customers/a+b@c.com`);
  });

  it("quotes field paths that are not simple identifiers", async () => {
    await firestoreAdminCommit([
      { collection: "Orders", id: "A", data: { "Fulfillment Status": "shipped", fulfillmentUpdatedAtMs: 1 } },
    ]);
    expect(sent.writes[0].updateMask.fieldPaths).toEqual(["`Fulfillment Status`", "fulfillmentUpdatedAtMs"]);
  });

  it("puts an updateTime precondition on a delete when a version is given", async () => {
    await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
      { collection: "Customers", id: "b@x.com", delete: true },
    ]);
    expect(sent.writes[0]).toEqual({
      delete: `${root}/Customers/a@x.com`,
      currentDocument: { updateTime: "2026-12-28T05:00:00.000000Z" },
    });
    expect(sent.writes[1]).toEqual({ delete: `${root}/Customers/b@x.com` });
  });

  it("maps a failed version precondition on a delete to ORDER_WRITE_CONFLICT", async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 400, status: "FAILED_PRECONDITION", message: "the stored version does not match" } }),
      { status: 400 },
    ));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
      { collection: "WindAdminAudit", id: "row-1", data: { action: "customer_delete" } },
    ]).catch((e) => e);
    expect(error.code).toBe("ORDER_WRITE_CONFLICT");
    expect(error.status).toBe(409);
  });

  it("does not reclassify valid JSON whose error.status is empty, even if the message mentions FAILED_PRECONDITION", async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 400, message: "commit failed; see FAILED_PRECONDITION docs" } }),
      { status: 400 },
    ));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
    ]).catch((e) => e);
    expect(error.code).toBeUndefined();
    expect(error.message).toContain("Firestore admin commit failed (400)");
  });

  it("still maps a non-JSON body that reports FAILED_PRECONDITION", async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      "FAILED_PRECONDITION: the stored version does not match",
      { status: 400 },
    ));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
    ]).catch((e) => e);
    expect(error.code).toBe("ORDER_WRITE_CONFLICT");
    expect(error.status).toBe(409);
  });

  it("does not treat ABORTED as ORDER_WRITE_CONFLICT, even with a versioned delete", async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 409, status: "ABORTED", message: "too much contention" } }),
      { status: 409 },
    ));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
    ]).catch((e) => e);
    expect(error.code).toBeUndefined();
    expect(error.message).toContain("Firestore admin commit failed (409)");
  });

  it("does not treat another error as ORDER_WRITE_CONFLICT, even with a versioned delete", async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 403, status: "PERMISSION_DENIED", message: "no" } }),
      { status: 403 },
    ));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
    ]).catch((e) => e);
    expect(error.code).toBeUndefined();
    expect(error.message).toContain("Firestore admin commit failed (403)");
  });

  it("still treats a bare HTTP 412 without FAILED_PRECONDITION as a plain error", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Precondition Failed", { status: 412 }));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true, version: "2026-12-28T05:00:00.000000Z" },
    ]).catch((e) => e);
    expect(error.code).toBeUndefined();
    expect(error.message).toContain("Firestore admin commit failed (412)");
  });

  it("leaves every other write path unchanged: same failure without a versioned delete stays a plain error", async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 400, status: "FAILED_PRECONDITION" } }),
      { status: 400 },
    ));
    const error = await firestoreAdminCommit([
      { collection: "Customers", id: "a@x.com", delete: true },
      { collection: "Orders", id: "WIND-1", data: { "Fulfillment Status": "shipped" } },
    ]).catch((e) => e);
    expect(error.code).toBeUndefined();
    expect(error.message).toContain("Firestore admin commit failed (400)");
  });

  it("rejects an id that would change the path", async () => {
    await expect(firestoreAdminCommit([{ collection: "Orders", id: "a/b", delete: true }])).rejects.toThrow();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
