// اختبار يرسم صفحة /account فعليًا بمخزن موقوف. الغرض: أي معرّف مستخدم في
// الصفحة وغير معرّف أو غير مستورد يفشل هنا، لا في الإنتاج — وهو ما حدث مع
// readHiddenOrderIds (ReferenceError) ولم يلتقطه next build.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const PHONE = "01026628476";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "token" }) }) }));
vi.mock("next/navigation", () => ({
  redirect: () => { throw new Error("redirect"); },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("@/lib/accountFlags", () => ({ isAccountOtpEnabled: () => true }));
vi.mock("@/lib/customerSession", () => ({
  SESSION_COOKIE: "wind_account",
  sessionIsValid: () => true,
  verifySessionToken: async () => ({ sessionId: "s1" }),
}));
vi.mock("@/lib/otpStore", () => ({ readSession: async () => ({ data: { phone: PHONE } }) }));
vi.mock("@/components/account/LogoutButton", () => ({ default: () => null }));
vi.mock("@/lib/accountOrderHides", () => ({ readHiddenOrderIds: vi.fn(async () => new Set()) }));
vi.mock("@/lib/accountOrders", () => ({
  describeError: (error) => `${error?.name || "Error"}: ${error?.message || ""}`,
  readAccountCreatedAtDetailed: vi.fn(async () => ({ value: null, error: "", detail: "" })),
  listAccountOrders: vi.fn(async () => ({ orders: [], nextCursor: null })),
}));

const { default: AccountPage } = await import("@/app/account/page");

const params = { searchParams: Promise.resolve({}) };

describe("صفحة /account ترسم بلا معرّف مفقود", () => {
  it("ترسم وتظهر «طلباتي» حين لا توجد طلبات", async () => {
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("طلباتي");
    expect(html).toContain("لا توجد طلبات مرتبطة بحسابك بعد.");
    expect(html).toContain("عضو منذ");
  });

  it("تعرض الطلبات حين يعود الاحتياطي بقائمة", async () => {
    const { listAccountOrders } = await import("@/lib/accountOrders");
    listAccountOrders.mockResolvedValueOnce({
      orders: [{ id: "WIND-1", orderNumber: 1852, createdAtMs: Date.parse("2026-12-21T09:00:00Z"), status: "paid", total: 1249.5, currency: "EGP", masked: false }],
      nextCursor: null,
      fallback: true,
      error: "UNEXPECTED",
      detail: "TypeError: boom",
    });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("1852");
    expect(html).not.toContain("تعذر تحميل الطلبات الآن");
    // الإجمالي والعملة وحدة واحدة: مسافة غير قابلة للكسر بينهما، فلا تنزل «ج.م»
    // وحدها إلى سطر ثانٍ داخل صف بارتفاع سطر واحد (وهو ما كان يقصّها).
    expect(html).toContain("\u00a0ج.م");
    expect(html).toContain("whitespace-nowrap font-semibold tabular-nums");
  });

  it("تعرض رسالة الفشل اللطيفة وحدها، بلا رمز تشخيصي على الشاشة", async () => {
    const { listAccountOrders } = await import("@/lib/accountOrders");
    listAccountOrders.mockResolvedValueOnce({ orders: [], nextCursor: null, error: "UNEXPECTED", detail: "ReferenceError: x is not defined" });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("تعذر تحميل الطلبات الآن");
    // سطر التشخيص المؤقت حُذف: لا رمز ولا رسالة خطأ خامة للعميل.
    expect(html).not.toContain("UNEXPECTED");
    expect(html).not.toContain("ReferenceError");
  });
});
