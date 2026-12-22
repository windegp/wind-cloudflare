// ============================================
// ✅ «شراء موثّق» — هل التقييم من مشترٍ حقيقي؟
// ============================================
//
// الشارة كانت تُعرض على **كل** تقييم بلا أي فحص (`ProductReviews.js:282`).
// هذا الملف هو الفحص الذي كان ناقصًا: تقييم يُعدّ موثّقًا فقط إذا وُجد طلب
// لهاتف صاحب التقييم يحتوي المنتج نفسه.
//
// التكلفة: استعلام واحد على `Orders` بمطابقة الهاتف (فهرس حقل واحد، مستخدم
// أصلًا في `/account`)، ثم فحص `lineItems` في الذاكرة. لا فهرس مركّب، ولا
// استعلام لكل منتج في الصفحة: الفحص يحدث **مرة واحدة عند كتابة التقييم**،
// وتُخزَّن النتيجة في الحقل `verifiedPurchase`، فالصفحة تقرأ بوليان جاهزًا
// بتكلفة صفر.
//
// القاعدة الأهم: **لا نثق بالمتصفح**. الحقل يُكتب من الخادم فقط؛ لو كتبه
// المتصفح لصار كل تقييم «موثّقًا» بكلمة واحدة في الكونسول.

import { serverOrderStore } from "@/lib/serverOrderStore";

const ORDERS_COLLECTION = "Orders";

/** هل يحتوي هذا الطلب على المنتج؟ يقبل معرّف المنتج أو الـhandle. */
export function orderContainsProduct(order, { productHandle, productId } = {}) {
  const items = Array.isArray(order?.lineItems) ? order.lineItems : [];
  const wanted = [productHandle, productId].filter(Boolean).map((value) => String(value).toLowerCase());
  if (!wanted.length) return false;
  return items.some((item) => {
    if (!item || typeof item !== "object") return false;
    const candidates = [item.productHandle, item.handle, item.productId, item.id, item.sku]
      .filter(Boolean)
      .map((value) => String(value).toLowerCase());
    return candidates.some((candidate) => wanted.includes(candidate));
  });
}

/**
 * هل اشترى صاحب هذا الهاتف هذا المنتج؟ استعلام واحد، ثم فحص في الذاكرة.
 * لا يُرجع أي بيانات من الطلب — بوليان فقط.
 */
export async function hasPurchasedProduct({ phone, productHandle, productId, store = serverOrderStore } = {}) {
  const normalized = String(phone || "").trim();
  if (!normalized) return false;
  if (!productHandle && !productId) return false;
  const rows = await store.query(ORDERS_COLLECTION, {
    filters: [{ field: "Phone", op: "EQUAL", value: normalized }],
    limit: 100,
  });
  return rows.some((row) => orderContainsProduct(row?.data, { productHandle, productId }));
}

/** الشارة تظهر فقط بحقل صريح قيمته true — لا بقيمة "true" النصية ولا بغيرها. */
export function showsVerifiedBadge(review) {
  return review?.verifiedPurchase === true;
}
