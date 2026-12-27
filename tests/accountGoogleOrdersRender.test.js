// رسم قائمة طلبات جوجل بعد الربط: الصف المعتّم يظهر بتاريخه وإجماليه فقط،
// والصف العادي يظهر برقمه وحالته ومنتجاته.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// زر الإخفاء جوّا الصف بيستخدم useRouter (بس لإعادة التحميل بعد الحفظ).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const { GoogleOrders } = await import("@/app/account/GoogleAccount");

const maskedDoc = {
  id: "masked-abc", masked: true, total: 900, createdAtMs: Date.parse("2026-12-01T00:00:00Z"),
  createdAtLabel: "١ ديسمبر ٢٠٢٦",
};
const openDoc = {
  id: "GNEW", masked: false, total: 1340, createdAtMs: Date.parse("2026-12-20T00:00:00Z"),
  data: { "Order Number": 1852, "Financial Status": "pending", Total: 1340, Shipping: 40,
    lineItems: [{ title: "منتج جديد", quantity: 2, productId: "new-1" }] },
};

describe("GoogleOrders", () => {
  it("الصف المعتّم بلا رقم ولا حالة ولا منتجات، والصف العادي كامل", () => {
    const html = renderToStaticMarkup(React.createElement(GoogleOrders, { orders: [maskedDoc, openDoc] }));
    // المعتّم: التاريخ ظاهر، ومفيش رقم ولا حالة ولا منتجات.
    expect(html).toContain("طلب سابق على حسابك");
    expect(html).toContain("١ ديسمبر ٢٠٢٦");
    expect(html).not.toContain("طلب #1500");
    expect(html).not.toContain("منتج قديم");
    expect(html).toContain("900");
    // العادي
    expect(html).toContain("طلب #1852");
    expect(html).toContain("منتج جديد");
    expect(html).toContain("اطلبه مرة أخرى");
    // تفاصيل الطلب مفتوحة للصف العادي وحده.
    expect(html.match(/<details/g)).toHaveLength(1);
  });

  it("قائمة فاضية ترسم لا شيء", () => {
    expect(renderToStaticMarkup(React.createElement(GoogleOrders, { orders: [] }))).toBe("");
  });
});
