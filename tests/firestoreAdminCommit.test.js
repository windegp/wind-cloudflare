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

  it("rejects an id that would change the path", async () => {
    await expect(firestoreAdminCommit([{ collection: "Orders", id: "a/b", delete: true }])).rejects.toThrow();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
