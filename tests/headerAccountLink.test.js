// مدخل الحساب في الهيدر صار رابطًا حقيقيًا إلى /account بدل الشيت الذي كان
// يقول «الحسابات متاحة قريباً». الشيت حُذف، والرابط في نفس مكان الأيقونة
// بنفس مقاسات الهيدر، وظاهر على الموبايل والديسكتوب معًا (لا كلاس إخفاء).
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const navbar = readFileSync(new URL("../src/components/layout/Navbar.js", import.meta.url), "utf8");
const sheetPath = new URL("../src/components/layout/AccountSheet.js", import.meta.url);

const linkAt = navbar.indexOf('href="/account"');
const linkBlock = navbar.slice(linkAt - 200, linkAt + 400);

describe("مدخل الحساب في الهيدر", () => {
  it("رابط إلى /account", () => {
    expect(linkAt).toBeGreaterThan(-1);
    expect(navbar).toMatch(/<Link\s*\n\s*href="\/account"/);
  });

  it("بنفس أيقونة ومقاس الهيدر ونص وصفي عربي", () => {
    expect(linkBlock).toContain("IconHalo icon={UserRound}");
    expect(linkBlock).toContain('aria-label="الحساب"');
    expect(linkBlock).toContain("h-[44px] w-[38px]");
  });

  it("ظاهر على الموبايل والديسكتوب: لا hidden ولا md:hidden على الرابط", () => {
    const classLine = linkBlock.split("\n").find((l) => l.includes("className="));
    expect(classLine).toBeTruthy();
    expect(classLine).not.toMatch(/\bhidden\b/);
    expect(classLine).not.toMatch(/md:hidden/);
  });

  it("لا بقايا للشيت القديم ولا نص «الحسابات متاحة قريباً»", () => {
    expect(existsSync(sheetPath)).toBe(false);
    expect(navbar).not.toContain("AccountSheet");
    expect(navbar).not.toContain("الحسابات متاحة قريباً");
    expect(navbar).not.toContain("isAccountOpen");
  });
});
