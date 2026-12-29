// بريد متحقَّق (جوجل أو كود البريد) = ملكية مثبتة: كل طلبات البريد تظهر كاملة،
// حتى الأقدم من إنشاء الحساب. جلسة الرقم تفضل بتعتّم طلبًا أقدم من الحساب،
// لأن الرقم بيتعاد تدويره. والنص المعتّم بقى يقول الحقيقة.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { emailOrderRows, isRowMasked, listOrdersByEmail } from "@/lib/accountOrders";
import { statusView } from "@/app/account/accountOrdersView";

const storeWith = (rows) => ({ query: vi.fn(async () => rows), get: vi.fn(async () => null) });

const order = (id, createdAt) => ({
  id,
  data: {
    "Order Number": 1888, Phone: "01055351494", "Created at": createdAt, Email: "m@x.com",
    Total: 1320, Currency: "EGP", "Financial Status": "paid",
    lineItems: [{ productTitle: "فستان", quantity: 1, price: 1250 }],
  },
});

const SIGNUP = Date.parse("2026-12-29T09:00:00Z"); // الحساب اتعمل النهاردة
const OLD_ORDER = "2026-12-01 10:00:00";           // طلب قبل إنشاء الحساب

describe("isRowMasked", () => {
  it("بريد متحقَّق: مفيش تعتيم حتى لطلب أقدم من الحساب", () => {
    expect(isRowMasked({ ownershipProven: true, accountMs: SIGNUP, createdAtMs: Date.parse(OLD_ORDER) })).toBe(false);
    expect(isRowMasked({ ownershipProven: true, accountMs: null, createdAtMs: Date.parse(OLD_ORDER) })).toBe(false);
  });

  it("جلسة رقم: طلب أقدم من الحساب يفضل معتَّم", () => {
    expect(isRowMasked({ ownershipProven: false, accountMs: SIGNUP, createdAtMs: Date.parse(OLD_ORDER) })).toBe(true);
  });

  it("جلسة رقم: تاريخ ناقص = معتَّم (فشل مغلق)", () => {
    expect(isRowMasked({ ownershipProven: false, accountMs: null, createdAtMs: Date.parse(OLD_ORDER) })).toBe(true);
    expect(isRowMasked({ ownershipProven: false, accountMs: SIGNUP, createdAtMs: null })).toBe(true);
  });
});

describe("جلسة جوجل: طلب قبل التسجيل يظهر كامل", () => {
  it("بلا تعتيم، وبرقم الطلب والحالة والمنتجات", async () => {
    const rows = await emailOrderRows("m@x.com", { store: storeWith([order("OLD", OLD_ORDER)]), accountDateMs: SIGNUP });
    expect(rows).toHaveLength(1);
    expect(rows[0].masked).toBe(false);
    expect(rows[0].orderNumber).toBe(1888);
    expect(rows[0].status).toBe("paid");
    expect(rows[0].items).toHaveLength(1);
    expect(rows[0].total).toBe(1320);
  });
});

describe("جلسة كود البريد: نفس النتيجة", () => {
  it("بلا تعتيم", async () => {
    const rows = await listOrdersByEmail("m@x.com", { store: storeWith([order("OLD", OLD_ORDER)]) });
    expect(rows[0].masked).toBe(false);
    expect(rows[0].orderNumber).toBe(1888);
  });
});

describe("نص الحالة المعتَّمة", () => {
  const maskedOrder = { masked: true, status: "paid", total: 1320, currency: "EGP" };

  it("«طلب قبل إنشاء الحساب» مش طلب تأكيد مستحيل", () => {
    expect(statusView(maskedOrder).label).toBe("طلب قبل إنشاء الحساب");
    expect(statusView(maskedOrder).label).not.toContain("تأكيد رقم الطلب");
  });

  it("النص القديم مابقاش موجود في الكود", () => {
    const view = readFileSync(new URL("../src/app/account/accountOrdersView.js", import.meta.url), "utf8");
    const details = readFileSync(new URL("../src/app/account/OrderDetails.js", import.meta.url), "utf8");
    expect(view).not.toContain("بانتظار تأكيد رقم الطلب");
    expect(details).not.toContain("بانتظار تأكيد رقم الطلب");
  });
});
