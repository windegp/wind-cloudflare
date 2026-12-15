import { beforeEach, expect, it, vi } from "vitest";

// firestoreAdminSet لازم تكون كتابة جزئية بـ updateMask: بتكتب الحقول
// اللي اتبعتت بس (زي setDoc(..., {merge:true}))، ومبتلمسش باقي المستند.
// ده اللي بيخلي حذف/استرجاع موضوع ما يمسحش العنوان والنص والصور.
const mocks = vi.hoisted(() => ({ token: vi.fn(), fetch: vi.fn() }));

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: mocks.token }));

import { firestoreAdminSet } from "@/lib/firestoreAdmin.js";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.FIREBASE_PROJECT_ID = "wind-reviews";
  mocks.token.mockResolvedValue("test-token");
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({}) });
  globalThis.fetch = mocks.fetch;
});

it("writes only the given fields and masks everything else", async () => {
  await firestoreAdminSet("guides", "my-topic", {
    slug: "my-topic",
    deleted: true,
    updatedAt: "2026-12-15T00:00:00.000Z",
  });

  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  const [url, init] = mocks.fetch.mock.calls[0];
  expect(url).toContain("/documents/guides/my-topic");
  expect(init.method).toBe("PATCH");

  const mask = new URL(url).searchParams.getAll("updateMask.fieldPaths").sort();
  expect(mask).toEqual(["deleted", "slug", "updatedAt"]);

  const sent = JSON.parse(init.body).fields;
  expect(Object.keys(sent).sort()).toEqual(["deleted", "slug", "updatedAt"]);
  expect(sent.deleted).toEqual({ booleanValue: true });
  expect(sent.title).toBeUndefined();
  expect(sent.body).toBeUndefined();
  expect(sent.imageDesktop).toBeUndefined();
});
