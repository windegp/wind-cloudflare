import { expect, it } from "vitest";
import {
  entryKey,
  findEntry,
  nextDraftSlug,
  slugTakenLocally,
} from "../src/lib/guidesDrafts.js";

// الحالة اللي كان فيها المحرر بيتلخبط: صفّين بنفس الـslug في نفس الجلسة
// (موضوع موجود + مسودة جديدة اتكتب لها نفس الرابط).
const existing = { slug: "melton-vs-knit-vs-jokh", title: "الموجود" };
const draft = { slug: "melton-vs-knit-vs-jokh", title: "المسودة", draftId: "draft-1", isNew: true };

it("gives two rows with the same slug distinct identities", () => {
  expect(entryKey(existing)).toBe("melton-vs-knit-vs-jokh");
  expect(entryKey(draft)).toBe("draft-1");
  const entries = [existing, draft];
  expect(findEntry(entries, "draft-1").title).toBe("المسودة");
  expect(findEntry(entries, "melton-vs-knit-vs-jokh").title).toBe("الموجود");
});

it("flags a slug already used by another row", () => {
  const entries = [existing, draft];
  expect(slugTakenLocally(entries, "melton-vs-knit-vs-jokh", "draft-1")).toBe(true);
  expect(slugTakenLocally(entries, "brand-new-slug", "draft-1")).toBe(false);
  // صفّ واحد بس في القائمة بالرابط ده: مش متعارض مع نفسه
  expect(slugTakenLocally([existing], "melton-vs-knit-vs-jokh", "melton-vs-knit-vs-jokh")).toBe(false);
});

it("mints a draft slug that no other row is using", () => {
  const now = 1797000000000;
  const first = nextDraftSlug([], now);
  const second = nextDraftSlug([first], now);
  expect(first).toMatch(/^guide-[a-z0-9]+$/);
  expect(second).not.toBe(first);
  expect(second.startsWith(first)).toBe(true);
});
