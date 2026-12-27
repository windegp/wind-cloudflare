// عمود «تاريخ إنشاء الحساب» في صفحة الأدمن: قراءة مباشرة من مستند العميل،
// وبلا أي اشتقاق من الطلبات. القيمة الغايبة أو غير القابلة للتحقق = «غير متاح».
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verifyAdminPermission: vi.fn(), query: vi.fn() }));

vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));
vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: { query: mocks.query } }));

import { GET } from "@/app/api/admin/customers/route";
import { accountCreatedAtDisplay, ACCOUNT_DATE_MISSING_LABEL } from "@/lib/accountCreatedAtDisplay";
import { formatDate } from "@/app/account/accountFormat";

const ISO = "2026-11-02T09:15:00.000Z";

describe("accountCreatedAtDisplay: قيمة موجودة", () => {
  it("تاريخ ISO صالح ⇒ يُعرض منسّقًا", () => {
    const shown = accountCreatedAtDisplay(ISO);
    expect(shown).toEqual({ text: formatDate(Date.parse(ISO)), ok: true, ms: Date.parse(ISO) });
    expect(shown.text).not.toBe(ACCOUNT_DATE_MISSING_LABEL);
  });

  it("تاريخ بلا وقت (YYYY-MM-DD) ⇒ صالح كذلك", () => {
    expect(accountCreatedAtDisplay("2026-01-05")).toMatchObject({ ok: true, ms: Date.parse("2026-01-05") });
  });
});

describe("accountCreatedAtDisplay: قيمة غايبة", () => {
  it.each([undefined, null, "", "   "])("%p ⇒ «غير متاح»", (value) => {
    expect(accountCreatedAtDisplay(value)).toEqual({ text: ACCOUNT_DATE_MISSING_LABEL, ok: false, ms: null });
  });
});

describe("accountCreatedAtDisplay: قيمة غير قابلة للتحقق", () => {
  it.each([
    ["نص مش تاريخ", "not-a-date"],
    ["تاريخ مستحيل في التقويم", "2026-02-30T00:00:00.000Z"],
    ["شهر مستحيل", "2026-13-01T00:00:00.000Z"],
    ["رقم (مش الصيغة اللي بيكتبها مسار الحساب)", 1766000000000],
    ["كائن", { seconds: 1766000000 }],
    ["مصفوفة", [ISO]],
  ])("%s ⇒ «غير متاح» (بلا تخمين)", (_label, value) => {
    expect(accountCreatedAtDisplay(value)).toEqual({ text: ACCOUNT_DATE_MISSING_LABEL, ok: false, ms: null });
  });
});

describe("مصدر القيمة: مستند العميل نفسه", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset().mockResolvedValue({ ok: true, uid: "staff-1", role: "orders", status: 200 });
    mocks.query.mockReset();
  });

  it("الـAPI بيرجّع accountCreatedAt كما هو على المستند", async () => {
    mocks.query.mockResolvedValue([
      { id: "c1", data: { Email: "a@example.com", accountCreatedAt: ISO } },
      { id: "c2", data: { Email: "b@example.com" } },
    ]);
    const res = await GET(new Request("https://windeg.com/api/admin/customers?tab=wind"));
    const body = await res.json();
    expect(body.customers[0].accountCreatedAt).toBe(ISO);
    expect(body.customers[1]).not.toHaveProperty("accountCreatedAt");
    // القراءة من مجموعة العملاء وحدها: مفيش أي استعلام على الطلبات.
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query.mock.calls[0][0]).toBe("Customers");
  });

  it("الموديول بلا أي مصدر بديل: مفيش استيراد لبيانات الطلبات ولا استدعاء لأقدم طلب", async () => {
    const fs = await import("node:fs");
    const source = fs.readFileSync("src/lib/accountCreatedAtDisplay.js", "utf8");
    const imports = source.split("\n").filter((line) => line.trimStart().startsWith("import "));
    expect(imports).toEqual(['import { formatDate } from "@/app/account/accountFormat";']);
    expect(source).not.toMatch(/readOldestOrderTime\s*\(|serverOrderStore|store\.query/);
  });
});
