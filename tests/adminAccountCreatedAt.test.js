// عمود «تاريخ إنشاء الحساب» في صفحة الأدمن: قراءة مباشرة من مستند العميل،
// وبلا أي اشتقاق من الطلبات. الصيغة المقبولة هي اللي بيكتبها التطبيق بالحرف
// (`Date#toISOString()` في `src/lib/customerAccount.js`)، وأي صيغة تانية = «غير متاح».
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verifyAdminPermission: vi.fn(), query: vi.fn() }));

vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));
vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: { query: mocks.query } }));

import { GET } from "@/app/api/admin/customers/route";
import {
  accountCreatedAtDisplay,
  parseAccountCreatedAt,
  ACCOUNT_DATE_MISSING_LABEL,
  ACCOUNT_CREATED_AT_FORMAT,
} from "@/lib/accountCreatedAtDisplay";
import { formatDate } from "@/app/account/accountFormat";

const ISO = "2026-11-02T09:15:00.000Z";
const missingResult = { text: ACCOUNT_DATE_MISSING_LABEL, ok: false, ms: null };

describe("الصيغة المقبولة: اللي بيكتبها التطبيق بالحرف", () => {
  it("الصيغة معلنة وواحدة", () => {
    expect(ACCOUNT_CREATED_AT_FORMAT).toBe("YYYY-MM-DDTHH:mm:ss.sssZ");
  });

  // كل قيمة بيكتبها الكاتب الفعلي (new Date(ms).toISOString()) لازم تتعرض،
  // وإلا تاريخ حقيقي على مستند عميل كان هيطلع «غير متاح» بالغلط.
  it.each([
    [Date.parse("2026-11-02T09:15:00.000Z")],
    [Date.parse("2026-01-05T00:00:00.000Z")],
    [Date.parse("2026-12-31T23:59:59.999Z")],
    [Date.parse("2025-06-01T12:34:56.789Z")],
    [1755000000123],
  ])("new Date(%p).toISOString() ⇒ يُعرض منسّقًا", (ms) => {
    const written = new Date(ms).toISOString();
    const shown = accountCreatedAtDisplay(written);
    expect(shown).toEqual({ text: formatDate(ms), ok: true, ms });
    expect(shown.text).not.toBe(ACCOUNT_DATE_MISSING_LABEL);
    expect(parseAccountCreatedAt(written)).toBe(ms);
  });

  it("ISO كامل ثابت: القيمة والمللي ثانية زي ما هي", () => {
    expect(accountCreatedAtDisplay(ISO)).toEqual({ text: formatDate(Date.parse(ISO)), ok: true, ms: Date.parse(ISO) });
  });
});

describe("صيغ قابلة للتحليل بـDate.parse ومرفوضة (مش اللي بيكتبه التطبيق)", () => {
  it.each([
    ["تاريخ نصي إنجليزي", "December 21, 2026"],
    ["تاريخ أمريكي", "12/21/2026"],
    ["تاريخ فقط", "2026-12-21"],
    ["ISO بلا مللي ثانية", "2026-12-21T09:15:00Z"],
    ["ISO بإزاحة بدل Z", "2026-12-21T09:15:00.000+00:00"],
    ["ISO بمسافة بدل T", "2026-12-21 09:15:00"],
    ["بلا Z", "2026-12-21T09:15:00.000"],
  ])("%s ⇒ «غير متاح»", (_label, value) => {
    // القيمة فعلًا بتتحلّل بـDate.parse — والرفض مقصود لأنها مش الصيغة المكتوبة.
    expect(Number.isFinite(Date.parse(value))).toBe(true);
    expect(parseAccountCreatedAt(value)).toBeNull();
    expect(accountCreatedAtDisplay(value)).toEqual(missingResult);
  });
});

describe("المطابقة حرفية: أي مسافة على الجانبين مرفوضة", () => {
  it("القيمة نفسها بلا مسافات تتعرض، وبنفس القيمة مع مسافة ترفض", () => {
    expect(accountCreatedAtDisplay(ISO)).toMatchObject({ ok: true });
    for (const padded of [` ${ISO}`, `${ISO} `, ` ${ISO} `, `\t${ISO}`, `${ISO}\n`]) {
      expect(parseAccountCreatedAt(padded)).toBeNull();
      expect(accountCreatedAtDisplay(padded)).toEqual(missingResult);
    }
  });
});

describe("قيمة غايبة", () => {
  it.each([undefined, null, "", "   "])("%p ⇒ «غير متاح»", (value) => {
    expect(accountCreatedAtDisplay(value)).toEqual(missingResult);
  });
});

describe("قيمة غير قابلة للتحقق", () => {
  it.each([
    ["نص مش تاريخ", "not-a-date"],
    ["تاريخ مستحيل في التقويم", "2026-02-30T00:00:00.000Z"],
    ["شهر مستحيل", "2026-13-01T00:00:00.000Z"],
    ["يوم مستحيل", "2026-04-31T00:00:00.000Z"],
    ["ساعة مستحيلة", "2026-12-21T25:00:00.000Z"],
    ["رقم (مش الصيغة اللي بيكتبها التطبيق)", 1766000000000],
    ["كائن", { seconds: 1766000000 }],
    ["مصفوفة", [ISO]],
    ["تاريخ فايرستور بصيغة كائن", { _seconds: 1766000000, _nanoseconds: 0 }],
  ])("%s ⇒ «غير متاح» (بلا تخمين)", (_label, value) => {
    expect(parseAccountCreatedAt(value)).toBeNull();
    expect(accountCreatedAtDisplay(value)).toEqual(missingResult);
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
