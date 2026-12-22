// ============================================
// شارة «شراء موثّق»: لا تُعرض بلا دليل شراء
// ============================================
//
// العيب الذي أغلقناه: `ProductReviews.js` كان يعرض شارة زرقاء على **كل**
// تقييم بلا أي فحص، فيقرأ العميل «مشترٍ موثّق» على تقييم قد يكون مكتوبًا بلا
// شراء. هذه الاختبارات تحرس ثلاثة أشياء: أن الشارة تحتاج حقلًا صريحًا من
// الخادم، وأن مطابقة المنتج تعمل بالمعرّف وبالـhandle، وأن الفحص استعلام
// واحد على الهاتف فقط (لا فهرس مركّب، ولا استعلام لكل منتج).
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { hasPurchasedProduct, orderContainsProduct, showsVerifiedBadge } from "@/lib/reviewVerification";

const PHONE = "01026628476";

const order = (items) => ({ lineItems: items });

describe("orderContainsProduct", () => {
  it("يطابق بـproductId أو handle أو sku", () => {
    expect(orderContainsProduct(order([{ productId: "abc", handle: "تيشيرت" }]), { productId: "abc" })).toBe(true);
    expect(orderContainsProduct(order([{ handle: "tee-1" }]), { productHandle: "tee-1" })).toBe(true);
    expect(orderContainsProduct(order([{ sku: "SKU-9" }]), { productHandle: "sku-9" })).toBe(true);
  });

  it("لا يطابق منتجًا آخر ولا طلبًا بلا عناصر", () => {
    expect(orderContainsProduct(order([{ productId: "other" }]), { productId: "abc" })).toBe(false);
    expect(orderContainsProduct({}, { productId: "abc" })).toBe(false);
    expect(orderContainsProduct(order([null, "x"]), { productId: "abc" })).toBe(false);
  });

  it("بلا معرّف مطلوب لا يطابق شيئًا", () => {
    expect(orderContainsProduct(order([{ productId: "abc" }]), {})).toBe(false);
  });
});

describe("hasPurchasedProduct", () => {
  const store = (rows) => ({ query: vi.fn(async () => rows) });

  it("استعلام واحد على Orders بالهاتف فقط، بلا فهرس مركّب", async () => {
    const s = store([]);
    await hasPurchasedProduct({ phone: PHONE, productHandle: "tee-1", store: s });
    expect(s.query).toHaveBeenCalledTimes(1);
    expect(s.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: PHONE }],
      limit: 100,
    });
  });

  it("صحيح فقط لو كان المنتج داخل أحد الطلبات", async () => {
    expect(await hasPurchasedProduct({ phone: PHONE, productId: "abc", store: store([{ data: order([{ productId: "abc" }]) }]) })).toBe(true);
    expect(await hasPurchasedProduct({ phone: PHONE, productId: "abc", store: store([{ data: order([{ productId: "zzz" }]) }]) })).toBe(false);
  });

  it("بلا هاتف أو بلا منتج لا يقرأ شيئًا", async () => {
    const s = store([]);
    expect(await hasPurchasedProduct({ phone: "", productId: "abc", store: s })).toBe(false);
    expect(await hasPurchasedProduct({ phone: PHONE, store: s })).toBe(false);
    expect(s.query).not.toHaveBeenCalled();
  });
});

describe("showsVerifiedBadge", () => {
  it("true فقط بقيمة بوليان صريحة", () => {
    expect(showsVerifiedBadge({ verifiedPurchase: true })).toBe(true);
    expect(showsVerifiedBadge({ verifiedPurchase: "true" })).toBe(false);
    expect(showsVerifiedBadge({ verifiedPurchase: 1 })).toBe(false);
    expect(showsVerifiedBadge({})).toBe(false);
    expect(showsVerifiedBadge(null)).toBe(false);
  });
});
