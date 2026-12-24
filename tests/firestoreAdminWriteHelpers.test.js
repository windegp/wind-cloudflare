// يفحص الطلب الفعلي (URL والجسم) المرسل إلى Firestore من firestoreAdminSet
// و firestoreAdminSetIfUnchanged — لا يمر عبر أي مخزن وهمي.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: async () => "t" }));

import { firestoreAdminSet, firestoreAdminSetIfUnchanged } from "@/lib/firestoreAdmin";

const root = "projects/p/databases/(default)/documents";
let calls;
beforeEach(() => {
  process.env.FIREBASE_PROJECT_ID = "p";
  calls = [];
  globalThis.fetch = vi.fn(async (url, options) => {
    calls.push({ url: String(url), body: options?.body ? JSON.parse(options.body) : null });
    return new Response("{}", { status: 200 });
  });
});

describe("firestoreAdminSetIfUnchanged", () => {
  const call = (collection, id, data, updateTime = "2026-12-24T10:00:00Z") =>
    firestoreAdminSetIfUnchanged(collection, id, data, updateTime);

  it("keeps an id with @ and + literal in the request body", async () => {
    await call("Customers", "a+b@c.com", { usedAt: 1 });
    expect(calls[0].body.writes[0].update.name).toBe(`${root}/Customers/a+b@c.com`);
  });

  it("keeps a Shopify id starting with # literal", async () => {
    await call("Orders", "#1001", { usedAt: 1 });
    expect(calls[0].body.writes[0].update.name).toBe(`${root}/Orders/#1001`);
  });

  it("quotes a field path with a space in the update mask", async () => {
    await call("Orders", "WIND-1", { "Financial Status": "paid", usedAt: 2 });
    expect(calls[0].body.writes[0].updateMask.fieldPaths).toEqual(["`Financial Status`", "usedAt"]);
  });

  it("rejects an id containing a slash without calling Firestore", async () => {
    await expect(call("Orders", "a/b", { usedAt: 1 })).rejects.toThrow(/Invalid Firestore document id/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("firestoreAdminSet", () => {
  it("quotes a field path with a space in the URL update mask", async () => {
    await firestoreAdminSet("Orders", "WIND-1", { "Fulfillment Status": "shipped" });
    expect(calls[0].url).toContain("updateMask.fieldPaths=%60Fulfillment%20Status%60");
    expect(calls[0].body.fields).toHaveProperty(["Fulfillment Status"]);
  });

  it("leaves a simple field path unquoted", async () => {
    await firestoreAdminSet("Policies", "shipping", { htmlContent: "<p/>" });
    expect(calls[0].url).toContain("updateMask.fieldPaths=htmlContent");
    expect(calls[0].url).not.toContain("%60");
  });

  it("keeps the document id in the URL path, encoded once", async () => {
    await firestoreAdminSet("Customers", "a+b@c.com", { usedAt: 1 });
    expect(calls[0].url).toContain(`/${root.split("/").pop()}/Customers/a%2Bb%40c.com?`);
    expect(calls[0].url).not.toContain("%2540");
  });

  it("quotes a dotted field path", async () => {
    await firestoreAdminSet("Orders", "WIND-1", { "counters.orders": 5 });
    expect(calls[0].url).toContain("updateMask.fieldPaths=%60counters.orders%60");
  });
});
