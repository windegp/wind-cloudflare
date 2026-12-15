import { expect, it } from "vitest";
import { guideErrorMessage } from "../src/lib/guidesErrors.js";

it("turns validation codes into short Arabic sentences", () => {
  expect(guideErrorMessage("missing_image")).toContain("صورة");
  expect(guideErrorMessage("missing_field:title")).toBe("الحقل «عنوان الموضوع» مطلوب.");
  expect(guideErrorMessage("field_too_long:body")).toContain("نص الموضوع");
  expect(guideErrorMessage("invalid_image:imageDesktop")).toContain("https://");
  expect(guideErrorMessage("invalid_slug")).toContain("رابط الموضوع");
  expect(guideErrorMessage("save_failed")).toContain("تعذر الحفظ");
  expect(guideErrorMessage("")).toBe("لم يتم التنفيذ. جرّب تاني.");
});
