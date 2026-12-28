// التدفّق القديم اللي اتشال: شاشة ربط جوجل، مراجعة الأرقام، مسار /api/account/link،
// صفحة الدخول كخطوة، وزر «تسجيل الخروج من كل الأجهزة» في الصفحة.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (file) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const exists = (file) => fs.existsSync(path.join(process.cwd(), file));

describe("اللي اتشال من التدفّق", () => {
  it("مسار الربط اليدوي اتشال", () => {
    expect(exists("src/app/api/account/link/route.js")).toBe(false);
  });

  it("مراجعة الربط (linkReview) اتشالت من المكتبة", async () => {
    const link = await import("@/lib/accountLink");
    expect(link.linkReview).toBeUndefined();
    expect(link.reviewFingerprint).toBeUndefined();
  });

  it("شاشة الربط ودعوة «ادخل بجوجل لتأكيد الربط» مش موجودة في المكوّن", () => {
    const panel = read("src/app/account/GoogleAccount.jsx");
    expect(panel).not.toContain("/api/account/link");
    expect(panel).not.toContain("الربط يبدأ من حساب رقم الهاتف");
    expect(panel).not.toContain("تأكيد الربط");
  });

  it("زر تسجيل الخروج من كل الأجهزة اتشال من الصفحة، ومساره لسه موجود للدعم", () => {
    const page = read("src/app/account/page.js");
    expect(page).not.toContain("RevokeAllSessionsButton");
    expect(exists("src/app/api/account/sessions/route.js")).toBe(true);
  });

  it("صفحة الدخول بقت تحويل لصفحة الحساب", () => {
    const login = read("src/app/account/login/page.js");
    expect(login).toContain('redirect("/account")');
    expect(login).not.toContain("use client");
  });

  it("قاعدة تاريخ الحساب ما بتقرأش الطلبات أبدًا", async () => {
    const { resolveAccountDateMs } = await import("@/lib/accountOrders");
    const forbidden = {
      get: async () => { throw new Error("must not read"); },
      query: async (collection) => { throw new Error(`must not read ${collection}`); },
      commit: async () => {},
    };
    expect(await resolveAccountDateMs("01012345678", { accountCreatedAt: null, store: forbidden })).toEqual({ ms: null, source: "none" });
  });
});
