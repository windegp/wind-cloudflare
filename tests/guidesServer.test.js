import { beforeEach, describe, expect, it, vi } from "vitest";

// سيرفر الأدلة لازم يقرأ كولكشن guides مرة واحدة في الرندر، ويشتق منه
// الأدلة + عنوان القسم + قائمة المحذوفة.
const mocks = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminList: mocks.list,
  parseFirestoreDoc: (doc) => ({ _id: doc.id, ...doc }),
}));

import { getGuidesData } from "../src/lib/guidesServer.js";

beforeEach(() => vi.clearAllMocks());

describe("guides server reads", () => {
  it("reads the collection once and derives guides, section and deleted topics", async () => {
    mocks.list.mockResolvedValue([
      { id: "_section", title: "قسم مخصص", subtitle: "عنوان فرعي" },
      { id: "melton-vs-knit-vs-jokh", deleted: true },
      { id: "extra-topic", title: "موضوع مضاف", body: "نص", imageDesktop: "https://media.windeg.com/x.jpg" },
    ]);

    const data = await getGuidesData();

    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(data.section).toEqual({ title: "قسم مخصص", subtitle: "عنوان فرعي" });
    expect(data.guides.map((guide) => guide.slug)).not.toContain("melton-vs-knit-vs-jokh");
    expect(data.guides.map((guide) => guide.slug)).toContain("extra-topic");
    expect(data.deletedGuides).toContainEqual({
      slug: "melton-vs-knit-vs-jokh",
      title: "الفرق بين الميلتون والتريكو والجوخ",
      builtin: true,
    });
  });
});
