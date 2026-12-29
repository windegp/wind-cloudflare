// جلسة جوجل لازم تشوف طلبات بريدها المتحقق زي جلسة كود الإيميل، وبنفس قواعد
// التعتيم، من غير أي قراءة بالهاتف ومن غير ما تفتح أي مستند عميل.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { emailOrderRows } from "@/lib/accountOrders";
import { headerPhoneAfterSave } from "@/app/account/headerPhone";

function storeWith(rows) {
  return { query: vi.fn(async () => rows), get: vi.fn(async () => null) };
}

const row = (id, createdAt, extra = {}) => ({
  id,
  data: {
    "Order Number": 1888, Phone: "01055351494", "Created at": createdAt,
    Total: 1320, Currency: "EGP", "Financial Status": "pending",
    lineItems: [{ productTitle: "فستان", quantity: 1, price: 1250 }], ...extra,
  },
});

describe("emailOrderRows", () => {
  it("بيقرا بالبريد المطبّع فقط", async () => {
    const store = storeWith([row("A", "2026-12-29 11:00:00")]);
    await emailOrderRows("  M@X.com ", { store, accountDateMs: 0 });
    expect(store.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Email", op: "EQUAL", value: "m@x.com" }],
      limit: expect.any(Number),
    });
  });

  it("بريد فاضي = مفيش قراءة", async () => {
    const store = storeWith([]);
    expect(await emailOrderRows("", { store })).toEqual([]);
    expect(store.query).not.toHaveBeenCalled();
  });

  it("بيمرّر قواعد التعتيم: طلب قبل تاريخ الحساب معتّم، وبعده ظاهر", async () => {
    const store = storeWith([row("OLD", "2026-12-01 10:00:00"), row("NEW", "2026-12-29 11:57:05")]);
    const rows = await emailOrderRows("m@x.com", { store, accountDateMs: Date.parse("2026-12-29T09:00:00Z") });
    const byId = Object.fromEntries(rows.map((r) => [r.orderNumber === null ? "masked" : r.id, r]));
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.masked)).toHaveLength(1);
    expect(rows.find((r) => !r.masked).total).toBe(1320);
  });

  it("بيستبعد الطلبات المخفية والمسودات", async () => {
    const store = storeWith([
      row("OK", "2026-12-29 11:00:00"),
      row("DRAFT", "2026-12-29 11:10:00", { "Financial Status": "abandoned" }),
      row("HIDDEN", "2026-12-29 11:20:00", { "customerHidden": true }),
    ]);
    const rows = await emailOrderRows("m@x.com", { store, accountDateMs: 0 });
    expect(rows.map((r) => r.orderNumber)).toEqual([1888]);
  });
});

describe("ربط المسار في صفحة الحساب", () => {
  const page = readFileSync(new URL("../src/app/account/page.js", import.meta.url), "utf8");

  it("جلسة جوجل بتقرا البريد المتحقق مع الـsub", () => {
    expect(page).toContain("emailOrderRows(email, { accountDateMs })");
    expect(page).toContain("subOrderRows(identity.googleSub, { ownershipProven: true, accountDateMs })");
  });

  it("دمج بلا تكرار: نفس المعرّف ما يظهرش مرتين", () => {
    expect(page).toContain("const seenIds = new Set(subRows.map((row) => row.id));");
    expect(page).toContain("mailRows.filter((row) => !seenIds.has(row.id))");
  });

  it("البريد جاي من الجلسة (توكن جوجل) مش من إدخال العميل", () => {
    expect(page).toContain('const email = String(session.data?.email || "");');
  });
});

describe("رقم الهاتف في رأس الملف الشخصي", () => {
  const tab = readFileSync(new URL("../src/app/account/ProfileTab.jsx", import.meta.url), "utf8");

  it("الرأس بيعرض الحالة المحلية مش الـprop", () => {
    expect(tab).toContain("useState(headerPhoneInitial(phone))");
    expect(tab).toContain("{shownPhone ? (");
    expect(tab).toContain('<span dir="ltr" className="inline-block">{shownPhone}</span>');
  });

  it("الحفظ الناجح بيحدّث الرقم المعروض فورًا، بلا قراءة تانية", () => {
    expect(tab).toContain('if (fields && Object.hasOwn(fields, "phone")) {');
    expect(tab).toContain("setShownPhone(headerPhoneAfterSave(phone, fields.phone));");
    expect(tab).not.toContain("fetch(\"/api/account\"");
  });
});

describe("headerPhoneAfterSave", () => {
  it("جلسة غير معتَّمة: الرقم المحفوظ يظهر زي ما هو", () => {
    expect(headerPhoneAfterSave("01012345678", "01098765432")).toBe("01098765432");
  });

  it("جلسة معتَّمة: الحفظ ما بيكشفش الرقم", () => {
    const shown = headerPhoneAfterSave("••••••••678", "01098765432");
    expect(shown).not.toContain("01098765432");
    expect(shown.endsWith("432")).toBe(true);
    expect(shown).toContain("•");
  });

  it("رقم غير صالح ما يمسحش المعروض", () => {
    expect(headerPhoneAfterSave("01012345678", "123")).toBe("01012345678");
  });

  it("مسح الرقم بيفضّي الرأس فورًا، معتَّم أو ظاهر", () => {
    expect(headerPhoneAfterSave("01012345678", "")).toBe("");
    expect(headerPhoneAfterSave("01012345678", "   ")).toBe("");
    expect(headerPhoneAfterSave("••••••••678", "")).toBe("");
  });

  it("مسح الرقم في المكوّن بيستخدم نفس القاعدة", () => {
    const tab = readFileSync(new URL("../src/app/account/ProfileTab.jsx", import.meta.url), "utf8");
    expect(tab).toContain("setShownPhone(headerPhoneAfterSave(phone, fields.phone));");
  });
});
