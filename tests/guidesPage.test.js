import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// صفحة /guides لازم تطبع كل المواضيع المنشورة في الـHTML (مش أول 3 بس)،
// عشان كل موضوع يبقى موجود في الصفحة القابلة للفهرسة.
const mocks = vi.hoisted(() => ({ getGuidesData: vi.fn() }));

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ children, href, ...props }) => h("a", { href, ...props }, children) };
});
vi.mock("@/lib/guidesServer", () => ({ getGuidesData: mocks.getGuidesData }));

import GuidesPage from "@/app/guides/page.js";

const guide = (i) => ({
  slug: `topic-${i}`,
  title: `موضوع ${i}`,
  excerpt: `وصف ${i}`,
  image: `https://media.windeg.com/p${i}.jpg`,
  imageMobile: `https://media.windeg.com/p${i}.jpg`,
  imageDesktop: `https://media.windeg.com/p${i}.jpg`,
  published: true,
});

beforeEach(() => vi.clearAllMocks());

it("renders every published topic, not only the first three", async () => {
  const guides = [1, 2, 3, 4, 5].map(guide);
  mocks.getGuidesData.mockResolvedValue({
    guides,
    section: { title: "دليل الشراء", subtitle: "مواضيع قد تساعدك" },
    deletedGuides: [],
  });

  const html = renderToStaticMarkup(await GuidesPage());
  const hrefs = [...html.matchAll(/href="\/guides\/([a-z0-9-]+)"/g)].map((match) => match[1]);

  expect(mocks.getGuidesData).toHaveBeenCalledTimes(1);
  expect(hrefs).toEqual(["topic-1", "topic-2", "topic-3", "topic-4", "topic-5"]);
});

it("leaves unpublished topics out of the page", async () => {
  mocks.getGuidesData.mockResolvedValue({
    guides: [{ ...guide(1) }, { ...guide(2), published: false }],
    section: { title: "دليل الشراء", subtitle: "" },
    deletedGuides: [],
  });

  const html = renderToStaticMarkup(await GuidesPage());
  const hrefs = [...html.matchAll(/href="\/guides\/([a-z0-9-]+)"/g)].map((match) => match[1]);

  expect(hrefs).toEqual(["topic-1"]);
});

it("renders a deliberate fallback card for a stored topic without an image", async () => {
  mocks.getGuidesData.mockResolvedValue({
    guides: [{ ...guide(9), image: "", imageMobile: "", imageDesktop: "" }],
    section: { title: "دليل الشراء", subtitle: "" },
    deletedGuides: [],
  });

  const html = renderToStaticMarkup(await GuidesPage());

  expect(html).toContain("موضوع 9");
  expect(html).not.toContain('src=""');
});
