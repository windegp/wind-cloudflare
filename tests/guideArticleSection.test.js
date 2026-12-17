import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// بلوك «مواضيع أخرى» في صفحة المقال لازم يقرأ نفس إعدادات قسم «دليل الشراء»
// اللي الرئيسية و/guides بيقروا منها، وإلا العنوان الفرعي يفضل ثابت في مكان
// واحد ومتحكم فيه في مكانين.
const mocks = vi.hoisted(() => ({ getGuidesData: vi.fn() }));

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ children, href, ...props }) => h("a", { href, ...props }, children) };
});
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/guidesServer", () => ({ getGuidesData: mocks.getGuidesData }));
// نص الموضوع نفسه مالوش علاقة بالبلوك اللي بنختبره.
vi.mock("@/components/guides/GuideBody", () => ({ default: () => null }));

import GuidePage from "@/app/guides/[slug]/page.js";

const guide = (i) => ({
  slug: `topic-${i}`,
  title: `موضوع ${i}`,
  seoTitle: `موضوع ${i} | دليل WIND Shopping`,
  seoDescription: `وصف ${i}`,
  excerpt: `مقتطف ${i}`,
  body: "## عنوان\n\nنص.",
  image: `https://media.windeg.com/p${i}.jpg`,
  imageMobile: `https://media.windeg.com/p${i}.jpg`,
  imageDesktop: `https://media.windeg.com/p${i}.jpg`,
  imagePositionY: 20,
  published: true,
});

const render = async (section) => {
  mocks.getGuidesData.mockResolvedValue({
    guides: [guide(1), guide(2), guide(3)],
    section,
    deletedGuides: [],
  });
  const html = renderToStaticMarkup(
    await GuidePage({ params: Promise.resolve({ slug: "topic-1" }) }),
  );
  return html;
};

beforeEach(() => vi.clearAllMocks());

it("takes the related-topics title and subtitle from the admin section", async () => {
  const html = await render({ title: "دليل الشراء", subtitle: "عنوان فرعي من الأدمن" });
  expect(html).toContain("عنوان فرعي من الأدمن");
  expect(html).not.toContain("مواضيع قد تساعدك");
});

it("takes the section title too, not a hardcoded one", async () => {
  const html = await render({ title: "دليل مختلف", subtitle: "عنوان فرعي" });
  expect(html).toContain("دليل مختلف");
});

it("hides the subtitle when the admin clears it", async () => {
  const html = await render({ title: "دليل الشراء", subtitle: "" });
  expect(html).not.toContain("مواضيع قد تساعدك");
  expect(html).not.toContain("موضوعات قد تساعدك");
});

it("falls back to the approved wording only when the section is missing", async () => {
  const html = await render(undefined);
  expect(html).toContain("موضوعات قد تساعدك");
  expect(html).toContain("دليل الشراء");
});
