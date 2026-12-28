// اختبار يرسم صفحة /account فعليًا بمخزن موقوف. الغرض: أي معرّف مستخدم في
// الصفحة وغير معرّف أو غير مستورد يفشل هنا، لا في الإنتاج — وهو ما حدث مع
// readHiddenOrderIds و HideOrderButton (ReferenceError) ولم يلتقطه next build.
// ويثبت أيضًا شكل صفّ الطلب القابل للفتح والنصوص المعتمدة.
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
vi.mock("@/lib/googleProfile", () => ({
  readProfile: async () => ({ firstName: "منى", phone: "0102••••476", address: "شارع ٩", governorate: "القاهرة", city: "مدينة نصر" }),
  listGoogleOrders: async () => [],
}));
vi.mock("@/lib/accountOrders", () => ({
  describeError: (error) => `${error?.name || "Error"}: ${error?.message || ""}`,
  readAccountCreatedAtDetailed: vi.fn(async () => ({ value: null, error: "", detail: "" })),
  readOldestOrderTime: vi.fn(async () => Date.parse("2026-06-01T12:00:00Z")),
  resolveAccountDateMs: vi.fn(async () => ({ ms: Date.parse("2026-06-01T12:00:00Z"), source: "oldest_order" })),
  listAccountOrders: vi.fn(async () => ({ orders: [], nextCursor: null })),
  listAllAccountOrders: vi.fn(async () => ({ orders: [], error: "", capped: false })),
  listHiddenOrders: vi.fn(async () => []),
  subOrderRows: vi.fn(async () => []),
}));

vi.mock("@/lib/accountIdentity", async () => {
  const actual = await vi.importActual("@/lib/accountIdentity");
  return {
    ...actual,
    resolveIdentity: vi.fn(async () => ({ status: "matched", showOrders: true, ownerEmail: "", storedEmails: [], docs: [] })),
  };
});

const { default: AccountPage } = await import("@/app/account/page");
const { listAccountOrders } = await import("@/lib/accountOrders");

const params = { searchParams: Promise.resolve({}) };

const order = (overrides = {}) => ({
  id: "WIND-1862ABCDEF12",
  orderNumber: 1862,
  createdAtMs: Date.parse("2026-12-21T09:00:00Z"),
  status: "paid",
  total: 1249.5,
  currency: "EGP",
  masked: false,
  subtotal: 1300,
  shipping: 60,
  discount: 110.5,
  discountLabel: "كود الخصم WIND10",
  items: [
    { title: "قميص كتان", quantity: 2, price: 650, size: "M", color: "" },
    { title: "بنطلون", quantity: 1, price: 550, size: "", color: "" },
  ],
  ...overrides,
});

describe("صفحة /account ترسم بلا معرّف مفقود", () => {
  it("ترسم وتظهر «طلباتي» حين لا توجد طلبات", async () => {
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("الطلبات");
    expect(html).toContain("لا توجد طلبات مرتبطة بحسابك بعد.");
    expect(html).toContain("عضو منذ");
    // التاريخ بصيغة ar-EG بأرقام عربية-هندية: ٠١‏/٠٦‏/٢٠٢٦ — أي أن السطر لم يبقَ «—».
    expect(html).toContain("٢٠٢٦");
    expect(html).not.toContain(">—<");
  });

  it("صفّ مختصر قابل للفتح، والفاتورة داخله، والإخفاء داخل الفتح", async () => {
    listAccountOrders.mockResolvedValueOnce({ orders: [order()], nextCursor: null });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
    expect(html).toContain("تفاصيل الطلب رقم 1862");
    expect(html).toContain("طلب رقم 1862");
    expect(html).toContain("مدفوع");
    expect(html).toContain("المنتجات");
    expect(html).toContain("قميص كتان");
    expect(html).toContain("الكمية: 2");
    expect(html).toContain("المجموع الفرعي");
    expect(html).toContain("الخصم — كود الخصم WIND10");
    expect(html).toContain("الشحن</dt>");
    expect(html).toContain("الإجمالي");
    expect(html).not.toContain("إخفاء من قائمتي");
    expect(html).toContain("whitespace-nowrap font-semibold tabular-nums");
    expect(html).toContain("\u00a0ج.م");
  });

  it("سطور الفاتورة تظهر فقط حين تجمع الإجمالي المعروض", async () => {
    listAccountOrders.mockResolvedValueOnce({ orders: [order()], nextCursor: null });
    const ok = renderToStaticMarkup(await AccountPage(params));
    expect(ok).toContain("المجموع الفرعي");
    expect(ok).toContain("الخصم — كود الخصم WIND10");
    expect(ok).toContain("الشحن");

    // مستند ناقص «Discount Amount»: 1300 + 60 = 1360 ≠ 1249.50 ← الإجمالي وحده.
    listAccountOrders.mockResolvedValueOnce({
      orders: [order({ discount: 0, discountLabel: "", subtotal: 1300, shipping: 60, total: 1249.5 })],
      hiddenOrders: [], nextCursor: null,
    });
    const mismatch = renderToStaticMarkup(await AccountPage(params));
    expect(mismatch).not.toContain("المجموع الفرعي");
    expect(mismatch).not.toContain("الشحن</dt>");
    expect(mismatch).toContain("الإجمالي");
    expect(mismatch).toContain("١٬٢٤٩٫٥٠");
  });

  it("الطلب المُعتَّم لا يعرض منتجاته", async () => {
    listAccountOrders.mockResolvedValueOnce({ orders: [order({ masked: true, orderNumber: null, status: "", items: [], discount: 0, shipping: 0, subtotal: 0 })], nextCursor: null });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("طلب سابق على حسابك");
    expect(html).not.toContain("المنتجات");
  });

  it("تعرض رسالة الفشل اللطيفة وحدها، بلا رمز تشخيصي على الشاشة", async () => {
    listAccountOrders.mockResolvedValueOnce({ orders: [], nextCursor: null, error: "UNEXPECTED", detail: "ReferenceError: x is not defined" });
    const html = renderToStaticMarkup(await AccountPage(params));
    expect(html).toContain("تعذر تحميل الطلبات الآن");
    expect(html).not.toContain("UNEXPECTED");
    expect(html).not.toContain("ReferenceError");
  });
});
