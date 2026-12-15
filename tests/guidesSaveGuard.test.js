import { beforeEach, expect, it, vi } from "vitest";

// حارس الـslug على السيرفر: موضوع جديد ممنوع ياخد رابط موضوع موجود
// (أساسي أو مضاف) أو رابط موضوع محذوف، لأن الحفظ كان بيكتب فوق القديم.
const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  getGuidesData: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: async () => ({ ok: true }),
}));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminSet: mocks.set,
  firestoreAdminDelete: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/kv-cache", () => ({ kvDeleteManyReport: async () => ({}) }));
vi.mock("@/lib/sitemapCache", () => ({ SITEMAP_KV_KEY: "sitemap_v2" }));
vi.mock("@/lib/guidesServer", () => ({ getGuidesData: mocks.getGuidesData }));

import { POST } from "@/app/api/admin/guides/route.js";

const validTopic = (slug) => ({
  slug,
  title: "موضوع جديد",
  seoTitle: "عنوان SEO للموضوع",
  seoDescription: "وصف تعريفي كافٍ للموضوع الجديد في دليل الشراء.",
  excerpt: "مقتطف قصير يظهر على الكارت.",
  imageDesktop: "https://media.windeg.com/products/new.jpg",
  body: "## عنوان\n\nنص الموضوع الجديد.",
});

const post = async (payload) => {
  const request = new Request("http://localhost/api/admin/guides", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const response = await POST(request);
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getGuidesData.mockResolvedValue({
    guides: [],
    section: { title: "دليل الشراء", subtitle: "" },
    deletedGuides: [],
    storedDocs: {
      // موضوع أساسي عدّله الأدمن قبل كده
      "melton-vs-knit-vs-jokh": { title: "عنوان معدّل", body: "نص معدّل" },
      // موضوع مضاف من الأدمن
      "added-topic": { title: "موضوع مضاف", body: "نص" },
      // موضوع محذوف (حذف ناعم)
      "deleted-topic": { title: "محذوف", body: "نص", deleted: true },
    },
  });
});

it("refuses a new topic that reuses a built-in topic's slug", async () => {
  const { status, body } = await post({
    action: "save-guide",
    originalSlug: "",
    guide: validTopic("melton-vs-knit-vs-jokh"),
  });
  expect(status).toBe(409);
  expect(body.error).toBe("slug_taken:builtin");
  expect(mocks.set).not.toHaveBeenCalled();
});

it("refuses a new topic that reuses an existing admin topic's slug", async () => {
  const { status, body } = await post({
    action: "save-guide",
    originalSlug: "",
    guide: validTopic("added-topic"),
  });
  expect(status).toBe(409);
  expect(body.error).toBe("slug_taken:topic");
  expect(mocks.set).not.toHaveBeenCalled();
});

it("refuses a new topic that reuses a soft-deleted topic's slug", async () => {
  const { status, body } = await post({
    action: "save-guide",
    originalSlug: "",
    guide: validTopic("deleted-topic"),
  });
  expect(status).toBe(409);
  expect(body.error).toBe("slug_taken:deleted");
  expect(mocks.set).not.toHaveBeenCalled();
});

it("still saves a genuine new topic and an edit of an existing one", async () => {
  const created = await post({
    action: "save-guide",
    originalSlug: "",
    guide: validTopic("brand-new-topic"),
  });
  expect(created.status).toBe(200);
  expect(mocks.set).toHaveBeenCalledTimes(1);

  const edited = await post({
    action: "save-guide",
    originalSlug: "melton-vs-knit-vs-jokh",
    guide: validTopic("melton-vs-knit-vs-jokh"),
  });
  expect(edited.status).toBe(200);
  expect(mocks.set).toHaveBeenCalledTimes(2);
});

it("refuses renaming an existing topic through save", async () => {
  const { status, body } = await post({
    action: "save-guide",
    originalSlug: "added-topic",
    guide: validTopic("some-other-slug"),
  });
  expect(status).toBe(400);
  expect(body.error).toBe("slug_rename_not_allowed");
  expect(mocks.set).not.toHaveBeenCalled();
});
