import { buildDiscountBreakdown, isStackingEnabled } from "@/lib/discountBreakdown";
import { getDb } from "@/lib/firebase";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from "firebase/firestore/lite";
import { computeBestOffer, getOfferGiftSelectionKey, isFreeShippingRuleEligible, isOfferLive } from "@/lib/offerEngine";
import {
  buildTrustedCustomerChoiceGiftSelection,
  hasPotentiallyCompleteCustomerChoiceGiftOffer,
  isCustomerChoiceGiftAllowed,
} from "@/lib/customerChoiceGiftPricing";
import { FREE_SHIPPING_THRESHOLD, SHIPPING_COST } from "@/lib/constants";
import { firestoreAdminGet } from "@/lib/firestoreAdmin";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { computeSubscriberDiscountAmount, normalizeSubscriberSettings } from "@/lib/subscriberDiscount";
import { normalizeGameSettings, percentForScore } from "@/lib/subscriberGame";
import { isFreeShippingThresholdMet } from "@/lib/shippingCalculations";
import { getCartRecovery } from "@/lib/cartRecoveryStore";
import { cartMatchesRecoveryItems, giftSelectionsMatch, isRecoveryActive } from "@/lib/cartRecovery";

const MAX_CART_LINES = 50;
const MAX_QTY_PER_LINE = 100;
const MAX_TOTAL_UNITS = 500;

// ⚠️ قايمة الحقول اللي التسعير بيقراها من مستند المنتج — مكان واحد بس.
// أي خصم/عرض/باقة جديدة تحتاج حقل جديد من المنتج لازم تضيفه هنا الأول؛
// اختبار tests/serverCheckoutPricing.productFields.test.js بيفشل لو الكود
// قرأ حقل مش موجود في القايمة، فمفيش حقل بيوصل للتسعير من غير ما يتسجل هنا.
// (id و_resolvedIdentifiers مش حقول في المستند — الكود هو اللي بيضيفهم.)
export const PRODUCT_PRICING_FIELDS = Object.freeze([
  "handle",
  "title",
  "price",
  "compareAtPrice",
  "status",
  "redirectedTo",
  "variants",
  "images",
  "image",
  "mainImage",
  "mainImageUrl",
  "folderName",
  "colorSwatches",
  "metafields",
  "category",
  "categories",
  "type",
]);

// المفاتيح المستخدمة جوه metafields (نفس القاعدة: تُسجَّل هنا قبل الاستخدام).
export const PRODUCT_PRICING_METAFIELD_KEYS = Object.freeze([
  "bundleProducts",
  "bundleDiscount",
  "bundleFreeShipping",
]);

export class CheckoutQuoteError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "CheckoutQuoteError";
    this.status = status;
  }
}

function money(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value !== "string") return NaN;
  const parsed = Number.parseFloat(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}

function normalizePhone(value) {
  return String(value || "").replace(/\D/g, "");
}

function toDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === "function") return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function getProductByIdentifier(db, item) {
  const identifiers = [
    item?.id,
    item?.productId,
    item?.handle,
    item?.productHandle,
  ].filter((value) => value !== undefined && value !== null && String(value).trim());

  if (!identifiers.length) {
    throw new CheckoutQuoteError("تعذر تحديد أحد المنتجات في السلة. أعد إضافة المنتج وحاول مرة أخرى.");
  }

  for (const identifier of [...new Set(identifiers.map(String))]) {
    const direct = await getDoc(doc(db, "products", identifier));
    if (direct.exists()) {
      let product = { ...direct.data(), id: direct.id };
      const resolvedIdentifiers = [direct.id];
      if (product.status === "Redirected" && product.redirectedTo) {
        const target = await getDoc(doc(db, "products", String(product.redirectedTo)));
        if (target.exists()) product = { ...target.data(), id: target.id };
      }
      return { ...product, _resolvedIdentifiers: resolvedIdentifiers };
    }

    const byHandle = await getDocs(
      query(collection(db, "products"), where("handle", "==", identifier), limit(1))
    );
    if (!byHandle.empty) {
      const found = byHandle.docs[0];
      let product = { ...found.data(), id: found.id };
      if (product.status === "Redirected" && product.redirectedTo) {
        const target = await getDoc(doc(db, "products", String(product.redirectedTo)));
        if (target.exists()) product = { ...target.data(), id: target.id };
      }
      return { ...product, _resolvedIdentifiers: [identifier] };
    }
  }

  throw new CheckoutQuoteError("أحد المنتجات في السلة لم يعد متاحاً. احذفه من السلة ثم أضفه مرة أخرى.", 409);
}

function matchesVariant(product, item) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length) return true;

  const selectedColor = String(item.selectedColor || "").trim().toLowerCase();
  const selectedSize = String(item.selectedSize || "").trim().toLowerCase();
  if (!selectedColor && !selectedSize) return true;

  return variants.some((variant) => {
    const first = String(variant.option1Value || "").trim().toLowerCase();
    const second = String(variant.option2Value || "").trim().toLowerCase();
    const colorMatch = !selectedColor || first === selectedColor || second === selectedColor;
    const sizeMatch = !selectedSize || first === selectedSize || second === selectedSize;
    return colorMatch && sizeMatch;
  });
}

function getBundleProductHandles(product) {
  const raw = product?.metafields?.bundleProducts;
  if (typeof raw !== "string") return [];
  return raw.split(",").map((value) => value.trim()).filter(Boolean);
}

function applyVerifiedBundlePricing(items) {
  const groups = new Map();
  let bundleDiscountTotal = 0;
  for (const item of items) {
    if (!item.bundleGroupId && (item.bundleRole || item.bundleParentId)) {
      throw new CheckoutQuoteError("بيانات الباقة غير مكتملة. احذف منتجات الباقة وأضفها مرة أخرى.", 409);
    }
    if (!item.bundleGroupId) continue;
    const key = String(item.bundleGroupId);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  for (const group of groups.values()) {
    const parentLines = group.filter((item) => item.bundleRole === "parent");
    if (parentLines.length !== 1 || group.some((item) => item.bundleRole !== "parent" && item.bundleRole !== "child")) {
      throw new CheckoutQuoteError("تعذر التحقق من إحدى الباقات في السلة. أعد إضافة الباقة.", 409);
    }

    const parent = parentLines[0];
    const parentId = String(parent.bundleParentId || "");
    if (!parentId || parent.id !== parentId) {
      throw new CheckoutQuoteError("تعذر التحقق من المنتج الأساسي للباقة. أعد إضافة الباقة.", 409);
    }

    const allowedHandles = getBundleProductHandles(parent._product);
    for (const child of group.filter((item) => item.bundleRole === "child")) {
      const childKeys = [String(child.id), String(child.handle)];
      if (!childKeys.some((key) => allowedHandles.includes(key))) {
        throw new CheckoutQuoteError("أحد المنتجات لم يعد ضمن هذه الباقة. أعد اختيار الباقة.", 409);
      }
    }

    const configuredDiscount = Number(parent._product?.metafields?.bundleDiscount ?? 0);
    const discountPercent =
      group.length >= 2 && Number.isFinite(configuredDiscount)
        ? Math.min(100, Math.max(0, configuredDiscount))
        : 0;

    let bundleSubtotal = 0;
    for (const item of group) {
      const basePrice = item.price;
      item.price = Math.round(basePrice * (1 - discountPercent / 100));
      item.compareAtPrice = discountPercent > 0 ? basePrice : item.compareAtPrice;
      if (discountPercent > 0) {
        bundleDiscountTotal += Math.max(0, basePrice - item.price) * item.qty;
      }
      bundleSubtotal += item.price * item.qty;
    }

    const rawLimit = Number(parent._product?.metafields?.bundleFreeShipping ?? 1850);
    const freeShippingLimit = Number.isFinite(rawLimit) ? rawLimit : 1850;
    const bundleFreeShipping = freeShippingLimit > 0 && bundleSubtotal >= freeShippingLimit;
    for (const item of group) item.bundleFreeShipping = bundleFreeShipping;
  }
  return bundleDiscountTotal;
}

async function resolveCartItems(db, cartItems) {
  if (!Array.isArray(cartItems) || cartItems.length === 0 || cartItems.length > MAX_CART_LINES) {
    throw new CheckoutQuoteError("السلة غير صالحة. حدّث الصفحة وحاول مرة أخرى.");
  }

  let totalUnits = 0;
  const resolved = [];

  // قراءة المنتجات بتبدأ كلها مع بعض بدل ما كل سطر يستنى اللي قبله.
  // التحقق بيفضل بنفس الترتيب بالظبط: بنتحقق من السطر وبعدين بنستنى قرايته هو
  // بس، فأول سطر فيه مشكلة بيرمي نفس الرسالة ونفس الكود زي الأول.
  const productReads = cartItems.map((item) => {
    const read = getProductByIdentifier(db, item);
    // السطر ده ممكن ما يتوصلش ليه لو سطر قبله رمى خطأ؛ بنمنع unhandled rejection.
    read.catch(() => {});
    return read;
  });

  for (let cartIndex = 0; cartIndex < cartItems.length; cartIndex += 1) {
    const item = cartItems[cartIndex];
    const qty = Number(item?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_LINE) {
      throw new CheckoutQuoteError("كمية أحد المنتجات غير صالحة. راجع السلة.");
    }
    totalUnits += qty;
    if (totalUnits > MAX_TOTAL_UNITS) {
      throw new CheckoutQuoteError("عدد القطع في السلة يتجاوز الحد المسموح.");
    }

    const product = await productReads[cartIndex];
    if (!matchesVariant(product, item)) {
      throw new CheckoutQuoteError("أحد المقاسات أو الألوان المختارة لم يعد متاحاً. راجع خيارات المنتج.", 409);
    }

    const price = money(product.price);
    if (!Number.isFinite(price) || price <= 0) {
      throw new CheckoutQuoteError("تعذر تأكيد سعر أحد المنتجات. يرجى التواصل معنا.");
    }

    const compareAtValue = money(product.compareAtPrice);
    const compareAtPrice =
      Number.isFinite(compareAtValue) && compareAtValue > price ? compareAtValue : null;

    // A legacy bundle line can carry a discounted client price without the
    // server-verifiable bundle identity introduced with this quote flow.
    // Ask the customer to re-add it rather than trusting that client price.
    const submittedPrice = money(item.price);
    const submittedCompareAt = money(item.compareAtPrice);
    if (
      !item.bundleGroupId &&
      Number.isFinite(submittedPrice) &&
      submittedPrice < price &&
      Number.isFinite(submittedCompareAt) &&
      submittedCompareAt >= price
    ) {
      throw new CheckoutQuoteError(
        "تم تحديث تسعير إحدى الباقات. احذف منتجات الباقة من السلة وأضفها مرة أخرى لإعادة تطبيق سعرها."
      , 409);
    }

    resolved.push({
      id: product.id,
      productId: product.id,
      handle: String(product.handle || product.id),
      productHandle: String(product.handle || product.id),
      title: String(product.title || item.title || "منتج"),
      price,
      compareAtPrice,
      qty,
      selectedSize: String(item.selectedSize || ""),
      selectedColor: String(item.selectedColor || ""),
      image: String(item.image || product.images?.[0] || product.mainImage || ""),
      category: product.category || product.type || "",
      categories: Array.isArray(product.categories) ? product.categories.map(String) : [],
      bundleFreeShipping: false,
      bundleGroupId: item.bundleGroupId ? String(item.bundleGroupId) : "",
      bundleParentId: item.bundleParentId ? String(item.bundleParentId) : "",
      bundleRole: item.bundleRole || "",
      requestedProductId: product._resolvedIdentifiers?.[0] || product.id,
      _product: product,
    });
  }

  const bundleDiscount = applyVerifiedBundlePricing(resolved);
  return { items: resolved, bundleDiscount };
}

async function resolveCustomerChoiceGiftSelections(db, purchaseItems, selections, offers, now, maxUnits = MAX_TOTAL_UNITS) {
  if (selections === undefined || selections === null) return [];

  const liveChoiceOffers = (Array.isArray(offers) ? offers : []).filter(
    (offer) => offer?.type === "buy_x_get_y_select_gift" && isOfferLive(offer, now)
  );
  // Expired/disabled choice-gift offers must not block an ordinary checkout.
  if (!liveChoiceOffers.length) return [];
  // Manual gift choices are optional. Ignore malformed or empty selection state.
  if (!Array.isArray(selections) || selections.length === 0) return [];
  if (!hasPotentiallyCompleteCustomerChoiceGiftOffer(
    purchaseItems, selections, liveChoiceOffers, now
  )) return [];
  if (selections.length > MAX_TOTAL_UNITS) {
    throw new CheckoutQuoteError("اختيارات الهدايا تتجاوز الحد المسموح. احذف بعض الاختيارات ثم حاول مرة أخرى.");
  }
  if (selections.length > maxUnits) {
    throw new CheckoutQuoteError("عدد الهدايا المختارة يتجاوز الحد المسموح.");
  }

  const seenSelectionIds = new Set();
  const productsByIdentifier = new Map();
  const resolved = [];

  for (const selection of selections) {
    // Manual gift choices are optional: stale or invalid selections are ignored
    // so an incomplete gift choice never blocks an otherwise valid checkout.
    if (!selection || typeof selection !== "object" || Array.isArray(selection)) continue;

    const selectionId = String(selection.selectionId || "").trim();
    if (!selectionId || selectionId.length > 128 || seenSelectionIds.has(selectionId)) continue;
    seenSelectionIds.add(selectionId);

    const cacheKey = JSON.stringify([
      selection.id,
      selection.productId,
      selection.handle,
      selection.productHandle,
    ]);
    try {
      let product = productsByIdentifier.get(cacheKey);
      if (!product) {
        product = await getProductByIdentifier(db, selection);
        productsByIdentifier.set(cacheKey, product);
      }

      if (!isCustomerChoiceGiftAllowed(product, liveChoiceOffers)) continue;
      if (!matchesVariant(product, selection)) continue;

      const trustedPrice = money(product.price);
      if (!Number.isFinite(trustedPrice) || trustedPrice <= 0) continue;

      const trustedSelection = buildTrustedCustomerChoiceGiftSelection(
        { ...selection, selectionId },
        product,
        trustedPrice
      );
      if (!trustedSelection) continue;

      const compareAtValue = money(product.compareAtPrice);
      trustedSelection.compareAtPrice =
        Number.isFinite(compareAtValue) && compareAtValue > trustedPrice ? compareAtValue : null;
      resolved.push(trustedSelection);
    } catch (error) {
      if (error instanceof CheckoutQuoteError) continue;
      throw error;
    }
  }

  return resolved;
}

// Reads go through the service account (serverOrderStore), not the public client
// SDK, so closing public read on Customers cannot break first-order detection.
export async function checkFirstOrder(email, phone) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedEmail || !normalizedEmail.includes("@") || normalizedPhone.length < 11) return false;

  // الثلاث قراءات بتبدأ مع بعض: الاستعلام مش محتاج نتيجة القراءتين، فمفيش
  // سبب يستنى دورها. النتيجة واحدة بنفس الترتيب (إيميل، موبايل، ثم الاستعلام).
  const [emailData, phoneDocData, phoneHits] = await Promise.all([
    serverOrderStore.getData("Customers", normalizedEmail),
    serverOrderStore.getData("Customers", normalizedPhone),
    serverOrderStore.query("Customers", {
      filters: [{ field: "Phone", op: "EQUAL", value: String(phone).trim() }],
      limit: 1,
    }),
  ]);

  if (emailData && Number(emailData["Total Orders"] || 0) > 0) return false;
  if (phoneDocData && Number(phoneDocData["Total Orders"] || 0) > 0) return false;
  if (phoneHits.length && Number(phoneHits[0].data["Total Orders"] || 0) > 0) return false;

  return true;
}

async function validatePromo(db, code, customer, cartItems, isFirstOrder, now, offers = []) {
  const normalizedCode = String(code || "").trim().toUpperCase();
  if (!normalizedCode) return null;

  const coupon = offers.find((offer) => offer.type === "coupon_fixed" && String(offer.couponCode || "").trim().toUpperCase() === normalizedCode);
  if (coupon) {
    if (!isOfferLive(coupon, now)) throw new CheckoutQuoteError("قسيمة الشراء غير مفعّلة أو انتهت صلاحيتها.");
    const eligibleItems = cartItems.filter((item) => {
      const keys = [item.id, item.handle].map(String);
      if (coupon.productScope === "selected") {
        const selected = Array.isArray(coupon.productIds) ? coupon.productIds.map(String) : [];
        if (!keys.some((key) => selected.includes(key))) return false;
      }
      const excluded = Array.isArray(coupon.excludedProductIds) ? coupon.excludedProductIds.map(String) : [];
      if (keys.some((key) => excluded.includes(key))) return false;
      if (coupon.excludeDiscounted === true && item.compareAtPrice && item.compareAtPrice > item.price) return false;
      return true;
    });
    const eligibleSubtotal = eligibleItems.reduce((sum, item) => sum + item.price * item.qty, 0);
    if (!eligibleItems.length || eligibleSubtotal < (Number(coupon.minCart) || 0)) throw new CheckoutQuoteError("القسيمة لا تنطبق على المنتجات الحالية أو لم يتحقق الحد الأدنى.");
    const amount = Number(coupon.config?.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new CheckoutQuoteError("إعداد مبلغ القسيمة غير صالح.", 409);
    const discountAmount = Math.min(amount, eligibleSubtotal, Number(coupon.maxDiscount) > 0 ? Number(coupon.maxDiscount) : amount);
    return {
      valid: true,
      code: normalizedCode,
      type: "coupon_fixed",
      value: amount,
      usageType: "unlimited",
      firstOrderOnly: false,
      freeShipping: false,
      discountAmount,
      scope: coupon.productScope === "selected"
        ? (Array.isArray(coupon.productIds) ? coupon.productIds.map(String) : [])
        : "all",
      excludedProductIds: Array.isArray(coupon.excludedProductIds)
        ? coupon.excludedProductIds.map(String)
        : [],
      excludeDiscounted: coupon.excludeDiscounted === true,
      minCart: Number(coupon.minCart) || 0,
      maxDiscount: Number(coupon.maxDiscount) || 0,
      message: "تم تفعيل قسيمة " + normalizedCode + " بخصم " + discountAmount + " ج.م.",
      couponOfferId: coupon.id,
      couponOfferName: coupon.name,
    };
  }

  // Service-account read: promoCodes carry usedBy emails, so public read is being closed.
  const promo = await serverOrderStore.getData("promoCodes", normalizedCode);
  if (!promo) throw new CheckoutQuoteError("كود الخصم غير معروف. تحقق من الكود وأدخله مرة أخرى.");

  if (promo.active !== true) throw new CheckoutQuoteError("كود الخصم غير مفعّل حالياً.");

  const expiry = toDate(promo.expiresAt);
  if (promo.expiresAt && (!expiry || now > expiry)) {
    throw new CheckoutQuoteError("انتهت صلاحية كود الخصم.");
  }

  if (promo.usageType === "single_use" || promo.usageType === "limited") {
    const maxUses = Math.max(1, Number(promo.maxUses) || 1);
    if ((Number(promo.usedCount) || 0) >= maxUses) {
      throw new CheckoutQuoteError("تم استنفاد عدد مرات استخدام هذا الكود.");
    }
  }

  // Codes issued in the first-order confirmation email belong to that customer only.
  // لكل حالة رسالة مختلفة عشان العميل يعرف يعمل إيه: بيانات ناقصة (لسه ماكتبش
  // الإيميل/الموبايل) ≠ بيانات مش مطابقة ≠ كود مش معروف. الرسالة بتظهر للعميل
  // زي ما هي من /api/validate-promo.
  const boundEmail = String(promo.boundEmail || "").trim().toLowerCase();
  const boundPhoneDigits = String(promo.boundPhone || "").replace(/\D/g, "");
  // مقارنة الموبايل بآخر 10 أرقام: نفس القاعدة المستخدمة في تتبع الطلب
  // ووضع التجربة، عشان 01055351494 و+201055351494 و00201055351494 يتطابقوا.
  const phoneKey = (value) => {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length >= 10 ? digits.slice(-10) : digits;
  };
  const boundPhone = phoneKey(boundPhoneDigits);
  if (boundEmail || boundPhone) {
    const email = String(customer.email || "").trim().toLowerCase();
    const phone = String(customer.phone || "").replace(/\D/g, "");
    const missing = [];
    if (boundEmail && !email) missing.push("البريد الإلكتروني");
    if (boundPhone && !phone) missing.push("رقم الهاتف");
    if (missing.length) {
      throw new CheckoutQuoteError(
        `هذا الكود مرتبط ببيانات العميل. أدخل ${missing.join(" و")} المستخدمين في طلبك الأول للتأكد من أن الكود خاص بك.`,
      );
    }
    if ((boundEmail && email !== boundEmail) || (boundPhone && phoneKey(phone) !== boundPhone)) {
      throw new CheckoutQuoteError(
        "هذا الكود مخصص لعميل آخر. تأكد من تطابق البريد الإلكتروني ورقم الهاتف مع بيانات طلبك الأول.",
      );
    }
  }
  const identifier = customer.email || normalizePhone(customer.phone);
  if (promo.firstOrderOnly && !isFirstOrder) {
    throw new CheckoutQuoteError("هذا الكود مخصص للطلب الأول فقط.");
  }

  if (promo.usageType === "once_per_customer" && identifier) {
    const usedBy = Array.isArray(promo.usedBy) ? promo.usedBy.map((value) => String(value).toLowerCase()) : [];
    if (usedBy.includes(identifier.toLowerCase())) {
      throw new CheckoutQuoteError("سبق لك استخدام كود الخصم هذا.");
    }
  }

  let applicableItems = cartItems;
  if (Array.isArray(promo.scope) && promo.scope.length > 0) {
    const scope = promo.scope.map(String);
    applicableItems = cartItems.filter((item) =>
      scope.includes(String(item.id)) || scope.includes(String(item.handle))
    );
    if (!applicableItems.length) {
      throw new CheckoutQuoteError("كود الخصم لا ينطبق على المنتجات الموجودة في سلتك.");
    }
  } else if (promo.scope && promo.scope !== "all" && !Array.isArray(promo.scope)) {
    throw new CheckoutQuoteError("إعداد نطاق كود الخصم غير صالح. يرجى التواصل معنا.", 409);
  }

  const applicableSubtotal = applicableItems.reduce((sum, item) => sum + item.price * item.qty, 0);
  let discountAmount = 0;
  const freeShipping = promo.type === "free_shipping";

  if (promo.type === "percent") {
    const percent = Number(promo.value);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
      throw new CheckoutQuoteError("إعداد نسبة كود الخصم غير صالح. يرجى التواصل معنا.", 409);
    }
    discountAmount = Math.round((applicableSubtotal * percent) / 100);
  } else if (promo.type === "fixed") {
    const fixed = Number(promo.value);
    if (!Number.isFinite(fixed) || fixed <= 0) {
      throw new CheckoutQuoteError("إعداد كود الخصم غير صالح. يرجى التواصل معنا.", 409);
    }
    discountAmount = Math.min(fixed, applicableSubtotal);
  } else if (!freeShipping) {
    throw new CheckoutQuoteError("نوع كود الخصم غير مدعوم.", 409);
  }

  return {
    valid: true,
    code: normalizedCode,
    type: promo.type,
    value: Number(promo.value) || 0,
    // Preserve the server-validated product scope for accurate cart recalculation.
    scope: Array.isArray(promo.scope) ? promo.scope.map(String) : "all",
    usageType: promo.usageType || "unlimited",
    firstOrderOnly: Boolean(promo.firstOrderOnly),
    freeShipping,
    discountAmount,
    message: freeShipping
      ? "تم تفعيل الشحن المجاني."
      : `تم التحقق من كود الخصم ${normalizedCode}.`,
  };
}

const SUBSCRIBER_EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

/** True when the email is in the Subscribers collection (read with the service account). */
export async function isSubscriberEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!SUBSCRIBER_EMAIL_RE.test(normalized)) return false;
  try {
    const found = await firestoreAdminGet("Subscribers", normalized);
    if (!found) return false;
    return found.fields?.status?.stringValue !== "unsubscribed";
  } catch (error) {
    // Fail closed: if we cannot confirm the subscription, no subscriber discount is given.
    console.error("[checkout-quote] Subscribers lookup failed:", error?.message);
    return false;
  }
}

/**
 * Eligibility of one customer for the subscriber discount (used by the quote and by the
 * checkout page, so both sides decide the same way). Returns null when not eligible.
 */
export async function getSubscriberDiscountOffer({ promotions, email, phone, isFirstOrder }) {
  const cfg = normalizeSubscriberSettings(promotions?.subscriberDiscount);
  const game = normalizeGameSettings(promotions);
  if (!cfg.enabled && !game.enabled) return null;
  const normalized = String(email || "").trim().toLowerCase();
  if (!SUBSCRIBER_EMAIL_RE.test(normalized)) return null;
  let found;
  try {
    found = await firestoreAdminGet("Subscribers", normalized);
  } catch (error) {
    console.error("[checkout-quote] Subscribers lookup failed:", error?.message);
    return null;
  }
  if (!found || found.fields?.status?.stringValue === "unsubscribed") return null;
  // مصدر الاشتراك يحدد الخصم وحده، فلا يجتمع خصم اللعبة وخصم الفوتر:
  // مشترك اللعبة بنسبتها الثابتة (أو نسبة الإخفاق) ما دامت اللعبة مفعلة،
  // ومشترك الفوتر بخصم الفوتر ما دام مفعّلاً. تفعيل كلٍّ مستقل عن الآخر.
  const rawScore = found.fields?.gameScore;
  const score = rawScore ? Number(rawScore.integerValue ?? rawScore.doubleValue) : NaN;
  const source = found.fields?.source?.stringValue;
  if (source === "game" || Number.isFinite(score)) {
    if (!game.enabled) return null;
    if (game.firstOrderOnly && !isFirstOrder) return null;
    return { name: cfg.name, type: "percent", value: percentForScore(score, game), firstOrderOnly: game.firstOrderOnly };
  }
  if (!cfg.enabled) return null;
  if (cfg.firstOrderOnly && !isFirstOrder) return null;
  return { name: cfg.name, type: cfg.type, value: cfg.value, firstOrderOnly: cfg.firstOrderOnly };
}

/**
 * Calculates checkout prices exclusively from current Firestore product,
 * offer, promo-code and site-settings data. Client-supplied prices are ignored.
 */
/**
 * استرجاع سلة متروكة بتوكن سري: لو اللقطة المحفوظة على السيرفر لسه في شباك
 * الـ ٧٢ ساعة والسلة الحالية مطابقة ليها والمنتجات لسه موجودة، نرجّع نفس
 * التسعير الموقّع وقت التخلي (أسعار + عرض + كود + شحن) بدل الأسعار الحالية.
 * أي اختلاف أو مشكلة بيرجّع null فيكمل التسعير العادي بالأسعار الحالية.
 */
async function resolveRecoveredCartQuote(db, input) {
  if (typeof input.recoveryToken !== "string" || !input.recoveryToken.trim()) return null;

  let recovery = null;
  try {
    recovery = await getCartRecovery(input.recoveryToken);
  } catch {
    // التخزين مش متاح: نسعّر عادي بدل ما نعطّل الشيك آوت.
    return null;
  }
  if (!recovery || !isRecoveryActive(recovery)) return null;

  const snapshotQuote = recovery.quote;

  // كود مكتوب دلوقتي مختلف عن كود اللقطة: التسعير الحالي يتطبق بالكود الجديد.
  const inputCode = String(input.promoCode || "").trim().toUpperCase();
  const snapshotCode = String(snapshotQuote.appliedPromo?.code || "").trim().toUpperCase();
  if (inputCode && inputCode !== snapshotCode) return null;

  if (!cartMatchesRecoveryItems(input.cartItems, snapshotQuote.cartItems)) return null;
  if (!giftSelectionsMatch(input.customerChoiceGiftSelections, snapshotQuote.customerChoiceGiftSelections)) return null;

  // لازم كل منتج في اللقطة يكون لسه موجود وبنفس المقاس/اللون المتاح.
  try {
    for (const item of (snapshotQuote.cartItems || []).slice(0, MAX_CART_LINES)) {
      const product = await getProductByIdentifier(db, item);
      if (!matchesVariant(product, item)) return null;
    }
  } catch {
    return null;
  }

  return { ...snapshotQuote, recoveredFromCart: true };
}

export async function createServerCheckoutQuote(input = {}) {
  const db = getDb();
  const now = new Date();

  const recoveredQuote = await resolveRecoveredCartQuote(db, input);
  if (recoveredQuote) return recoveredQuote;
  const customer = {
    email: String(input.customerEmail || "").trim().toLowerCase(),
    phone: String(input.customerPhone || "").trim(),
  };

  // كود الخصم دايمًا محتاج فحص «أول طلب»، فبنبدأه من هنا بالتوازي مع قراءة
  // المنتجات والإعدادات بدل ما يستنى دوره — نفس القراءات ونفس النتيجة بالظبط.
  const earlyFirstOrderCheck = String(input.promoCode || "").trim()
    ? checkFirstOrder(customer.email, customer.phone)
    : null;
  // ممكن ما يتوصلش ليه لو القسيمة اتطابقت من العروض (isCouponCode)؛ بنمنع
  // unhandled rejection من غير ما نغيّر مسار الأخطاء العادي.
  if (earlyFirstOrderCheck) earlyFirstOrderCheck.catch(() => {});

  const { items, bundleDiscount } = await resolveCartItems(db, input.cartItems);
  const paidSubtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const paidUnitCount = items.reduce((sum, item) => sum + item.qty, 0);
  const offersEnvironment = input.offersEnvironment === "preview" ? "preview" : "production";
  const [settingsSnap, offersSnap, shippingRulesSnap] = await Promise.all([
    getDoc(doc(db, "settings", "siteSettings")),
    getDocs(collection(db, "offers")),
    getDoc(doc(db, "settings", `offerShippingRules_${offersEnvironment}`)),
  ]);

  const settings = settingsSnap.exists() ? settingsSnap.data() : {};
  const promotions = settings.promotions || {};
  const freeShippingRule = shippingRulesSnap.exists() ? shippingRulesSnap.data() : null;
  const offers = offersSnap.docs
    .map((offerDoc) => ({ id: offerDoc.id, ...offerDoc.data() }))
    .filter((offer) => offer.active === true && (offersEnvironment === "preview"
      ? offer.environment === "preview"
      : offer.environment !== "preview"));
  // Avoid customer-document reads when the first-order discount is disabled
  // and no promo code was entered. The lookup uses loaded offers for this environment.
  const normalizedInputCode = String(input.promoCode || "").trim().toUpperCase();
  const isCouponCode = normalizedInputCode && offers.some((offer) =>
    offer.type === "coupon_fixed" &&
    String(offer.couponCode || "").trim().toUpperCase() === normalizedInputCode
  );
  const subscriberSettings = normalizeSubscriberSettings(promotions.subscriberDiscount);
  const gameSettings = normalizeGameSettings(promotions);
  // فحص «أول طلب» بيتقري من الإعدادات في كل طلب، ومش بيشتغل إلا لو isFirstOrder
  // ممكن يغيّر ناتج التسعير فعلاً: خصم أول طلب مفعّل بقيمة صالحة، أو كود خصم
  // (مش قسيمة عرض)، أو خصم مشتركين/لعبة مقيّد بأول طلب. غير كده النتيجة مش
  // مستخدمة في أي رقم، فالقراءات بتتخطى — وأول ما أي إعداد منهم يتفعّل بيرجع يشتغل.
  const firstOrderDiscountIsActive =
    promotions.firstOrderEnabled === true &&
    Number(promotions.firstOrderDiscount) > 0 &&
    Number(promotions.firstOrderDiscount) <= 100;
  const nextOrderEmailIsActive =
    promotions.nextOrderEmail?.enabled === true &&
    Number(promotions.nextOrderEmail?.percent) > 0 &&
    Number(promotions.nextOrderEmail?.percent) <= 100;
  const needsFirstOrderCheck =
    firstOrderDiscountIsActive ||
    nextOrderEmailIsActive ||
    (Boolean(input.promoCode) && !isCouponCode) ||
    (subscriberSettings.enabled && subscriberSettings.firstOrderOnly === true) ||
    (gameSettings.enabled && gameSettings.firstOrderOnly === true);
  const isFirstOrder =
    needsFirstOrderCheck
      ? await (earlyFirstOrderCheck || checkFirstOrder(customer.email, customer.phone))
      : false;

  const promo = await validatePromo(
    db,
    input.promoCode,
    customer,
    items,
    isFirstOrder,
    now,
    offers
  );

  const firstOrderDiscount =
    isFirstOrder &&
    promotions.firstOrderEnabled === true &&
    Number(promotions.firstOrderDiscount) > 0 &&
    Number(promotions.firstOrderDiscount) <= 100
      ? Math.round((paidSubtotal * Number(promotions.firstOrderDiscount)) / 100)
      : 0;

  const subscriberOffer = await getSubscriberDiscountOffer({
    promotions,
    email: customer.email,
    phone: customer.phone,
    isFirstOrder,
  });
  const subscriberDiscount = subscriberOffer
    ? computeSubscriberDiscountAmount(subscriberOffer, paidSubtotal)
    : 0;

  const customerChoiceGiftSelections = await resolveCustomerChoiceGiftSelections(
    db,
    items,
    input.customerChoiceGiftSelections,
    offers,
    now,
    Math.max(0, MAX_TOTAL_UNITS - paidUnitCount)
  );
  const offerResult = computeBestOffer(items, offers, now, customerChoiceGiftSelections);
  const stackingEnabled = isStackingEnabled(promotions, freeShippingRule);
  // Codes and product offers compete in every mode. A tie goes to the code.
  const offerWins = offerResult.discount > (Number(promo?.discountAmount) || 0);
  const winner = { source: offerWins ? "offer" : promo?.discountAmount > 0 ? "promo" : firstOrderDiscount >= subscriberDiscount && firstOrderDiscount > 0 ? "first_order" : subscriberDiscount > 0 ? "subscriber" : "none" };

  // A qualifying buy-X-get-Y gift is an additional line, so its original
  // value is included in subtotal and offset by the offer discount.
  const autoGiftSubtotal =
    winner.source === "offer" && offerResult.offer?.type === "buy_x_get_y"
      ? (offerResult.offerBenefits?.lines || []).reduce(
          (sum, line) => sum + line.discountedUnits.reduce(
            (lineSum, unit) => lineSum + (unit.autoAdded === true ? Math.max(0, Number(unit.originalPrice) || 0) : 0),
            0
          ),
          0
        )
      : 0;
  const customerChoiceGiftFinancials =
    winner.source === "offer" && offerResult.offer?.type === "buy_x_get_y_select_gift"
      ? (offerResult.offerBenefits?.giftLines || []).reduce(
          (totals, line) => {
            const itemPrice = Math.max(0, Number(line.item?.price) || 0);
            const compareAt = Number(line.item?.compareAtPrice);
            const originalUnitPrice =
              Number.isFinite(compareAt) && compareAt > itemPrice ? compareAt : itemPrice;
            const quantity =
              Math.max(0, Number(line.regularQty) || 0) + (line.discountedUnits?.length || 0);
            totals.subtotal += itemPrice * quantity;
            totals.originalSubtotal += originalUnitPrice * quantity;
            totals.productMarkdown += (originalUnitPrice - itemPrice) * quantity;
            return totals;
          },
          { subtotal: 0, originalSubtotal: 0, productMarkdown: 0 }
        )
      : { subtotal: 0, originalSubtotal: 0, productMarkdown: 0 };
  const customerChoiceGiftSubtotal = customerChoiceGiftFinancials.subtotal;
  const customerChoiceGiftOfferDiscount =
    winner.source === "offer" && offerResult.offer?.type === "buy_x_get_y_select_gift"
      ? Math.max(0, Number(offerResult.offerBenefits?.discount) || 0)
      : 0;
  const subtotal = paidSubtotal + autoGiftSubtotal + customerChoiceGiftSubtotal;
  const breakdown = buildDiscountBreakdown({
    subtotal, offerAmount: offerWins ? offerResult.discount : 0,
    offerLabel: `عرض: ${offerResult.offer?.name || "خصم"}`,
    promoAmount: promo?.discountAmount,
    promoLabel: `${promo?.type === "coupon_fixed" ? "قسيمة شراء" : "كود الخصم"} ${promo?.code || ""}`.trim(),
    firstOrderAmount: firstOrderDiscount, subscriberAmount: subscriberDiscount,
    subscriberLabel: subscriberOffer?.name,
  });
  const discount = breakdown.discount;
  const autoLine = breakdown.lines.find(line => ["subscriber", "first_order"].includes(line.source));
  const promoPart = breakdown.lines.find(line => line.source === "promo")?.amount || 0;

  const shippingCostByGovernorate = promotions.shippingCostByGovernorate || {};
  const configuredShipping =
    shippingCostByGovernorate[input.governorate] ??
    promotions.shippingCost ??
    SHIPPING_COST;
  const shippingCost = Math.max(0, Number(configuredShipping) || 0);
  const freeShippingThreshold = Math.max(
    0,
    Number(promotions.freeShippingThreshold ?? FREE_SHIPPING_THRESHOLD) || 0
  );
  // The store-wide threshold is checked against the amount payable for products after the winning cash discount.
  const freeShippingByThreshold = isFreeShippingThresholdMet(subtotal, discount, freeShippingThreshold);
  const freeShippingByPromo = Boolean(promo?.freeShipping);
  const freeShippingByBundle = items.some((item) => item.bundleFreeShipping === true);
  const freeShippingByRule = isFreeShippingRuleEligible(items, freeShippingRule);
  const shipping =
    freeShippingByThreshold || freeShippingByPromo || freeShippingByBundle || freeShippingByRule
      ? 0
      : shippingCost;
  const total = Math.max(0, Number((subtotal - discount + shipping).toFixed(2)));

  const appliedPromo =
    promo && (promo.freeShipping || promoPart > 0) ? promo : null;
  const appliedOffer = winner.source === "offer" ? offerResult.offer : null;
  const appliedOffers = winner.source === "offer" ? offerResult.appliedOffers : [];
  // Reuse the exact per-unit allocation selected by the shared offer engine.
  const offerBenefits = winner.source === "offer" ? offerResult.offerBenefits : null;

  const benefitsByCartIndex = new Map(
    (offerBenefits?.lines || []).map((line) => [line.cartIndex, line])
  );
  const paidLineItems = items.flatMap((item, cartIndex) => {
    const baseLine = {
      productId: item.productId,
      productHandle: item.productHandle,
      productTitle: item.title,
      name: `${item.title}${item.selectedSize ? " - " + item.selectedSize : ""}`,
      compareAtPrice: item.compareAtPrice,
      selectedSize: item.selectedSize,
      selectedColor: item.selectedColor,
      image: item.image,
      // Carried so the confirmation email can pick same-category
      // recommendations from the line items alone.
      category: item.category || "",
      categories: Array.isArray(item.categories) ? item.categories : [],
    };
    const benefitLine = benefitsByCartIndex.get(cartIndex);
    if (!benefitLine) {
      return [{ ...baseLine, price: item.price, quantity: item.qty }];
    }

    const lines = [];
    if (benefitLine.regularQty > 0) {
      lines.push({ ...baseLine, price: item.price, quantity: benefitLine.regularQty });
    }
    benefitLine.discountedUnits.forEach((unit) => {
      if (unit.autoAdded === true) {
        const giftSelections =
          input.offerGiftSelections && typeof input.offerGiftSelections === "object" && !Array.isArray(input.offerGiftSelections)
            ? input.offerGiftSelections
            : {};
        const originalCartItem = Array.isArray(input.cartItems) ? input.cartItems[cartIndex] : null;
        const originalGiftKey = getOfferGiftSelectionKey(offerBenefits.offerId, originalCartItem || item);
        const selection = giftSelections[unit.giftKey] || giftSelections[originalGiftKey] || {};
        const selectedSize = String(selection.selectedSize ?? item.selectedSize ?? "");
        const selectedColor = String(selection.selectedColor ?? item.selectedColor ?? "");
        if (!matchesVariant(item._product, { ...item, selectedSize, selectedColor })) {
          throw new CheckoutQuoteError("لون أو مقاس الهدية المجانية لم يعد متاحاً. اختر خياراً آخر.", 409);
        }

        lines.push({
          ...baseLine,
          name: `${item.title}${selectedSize ? " - " + selectedSize : ""}`,
          price: unit.finalPrice,
          originalPrice: unit.originalPrice,
          unitDiscount: unit.discount,
          quantity: 1,
          selectedSize,
          selectedColor,
          image: String(selection.image || item.image || ""),
          isOfferBenefit: true,
          isFree: unit.free,
          isAutoAddedOfferGift: true,
          offerId: offerBenefits.offerId,
          offerIds: offerBenefits.offerIds,
          offerType: offerBenefits.offers.map((offer) => offer.type).join("+"),
          offerTypes: offerBenefits.offers.map((offer) => offer.type),
          offerNames: offerBenefits.offers.map((offer) => offer.name),
        });
        return;
      }

      lines.push({
        ...baseLine,
        price: unit.finalPrice,
        originalPrice: unit.originalPrice,
        unitDiscount: unit.discount,
        quantity: 1,
        isOfferBenefit: true,
        isFree: unit.free,
        offerId: offerBenefits.offerId,
        offerIds: offerBenefits.offerIds,
        offerType: offerBenefits.offers.map((offer) => offer.type).join("+"),
        offerTypes: offerBenefits.offers.map((offer) => offer.type),
        offerNames: offerBenefits.offers.map((offer) => offer.name),
      });
    });
    return lines;
  });

  const customerChoiceGiftLineItems =
    winner.source === "offer" && offerResult.offer?.type === "buy_x_get_y_select_gift"
      ? (offerBenefits?.giftLines || []).flatMap((giftLine) => {
          const giftItem = customerChoiceGiftSelections[giftLine.selectionIndex];
          if (!giftItem) return [];

          const baseLine = {
            productId: giftItem.id,
            productHandle: giftItem.handle,
            productTitle: giftItem.title,
            name: `${giftItem.title}${giftItem.selectedSize ? " - " + giftItem.selectedSize : ""}`,
            compareAtPrice: giftItem.compareAtPrice,
            selectedSize: giftItem.selectedSize,
            selectedColor: giftItem.selectedColor,
            image: giftItem.image,
            category: giftItem.category || "",
            categories: Array.isArray(giftItem.categories) ? giftItem.categories : [],
            isCustomerChoiceGiftSelection: true,
            giftSelectionId: giftItem.selectionId,
            offerId: offerBenefits.offerId,
            offerIds: offerBenefits.offerIds,
            offerType: offerBenefits.offers.map((offer) => offer.type).join("+"),
            offerTypes: offerBenefits.offers.map((offer) => offer.type),
            offerNames: offerBenefits.offers.map((offer) => offer.name),
          };

          const lines = [];
          if (giftLine.regularQty > 0) {
            lines.push({
              ...baseLine,
              price: giftItem.price,
              quantity: giftLine.regularQty,
            });
          }

          giftLine.discountedUnits.forEach((unit) => {
            lines.push({
              ...baseLine,
              price: unit.finalPrice,
              originalPrice: unit.originalPrice,
              unitDiscount: unit.discount,
              quantity: 1,
              isOfferBenefit: true,
              isFree: unit.free,
            });
          });
          return lines;
        })
      : [];
  const lineItems = [...paidLineItems, ...customerChoiceGiftLineItems];

  const originalSubtotal = items.reduce(
    (sum, item) => sum + (item.compareAtPrice ?? item.price) * item.qty,
    autoGiftSubtotal + customerChoiceGiftFinancials.originalSubtotal
  );
  const productDiscountTotal = items.reduce(
    (sum, item) => sum + Math.max(0, (item.compareAtPrice ?? item.price) - item.price) * item.qty,
    autoGiftSubtotal + customerChoiceGiftFinancials.productMarkdown + customerChoiceGiftOfferDiscount
  );

  return {
    subtotal,
    discount,
    shipping,
    total,
    discountSource: winner.source,
    appliedOffer,
    appliedOffers,
    offerBenefits,
    customerChoiceGiftStatus: offerResult.customerChoiceGiftStatus || null,
    customerChoiceGiftSelections: customerChoiceGiftSubtotal > 0
      ? customerChoiceGiftSelections.map(({ _product, ...item }) => item)
      : [],
    appliedPromo,
    isFirstOrder,
    codeNotApplied: Boolean(promo?.discountAmount > 0 && offerWins),
    stackingEnabled,
    discountLines: breakdown.lines,
    subscriberDiscount: autoLine?.source === "subscriber" && subscriberOffer
      ? { ...subscriberOffer, amount: autoLine.amount } : null,
    stackedDiscount: autoLine ? { source: autoLine.source, amount: autoLine.amount, label: autoLine.label } : null,
    promoDiscountAmount: promoPart,
    lineItems,
    cartItems: items.map(({ _product, ...item }) => item),
    originalSubtotal,
    productDiscountTotal,
    freeShipping: shipping === 0,
    freeShippingByThreshold,
    freeShippingByPromo,
    freeShippingByBundle,
    freeShippingByRule,
    firstOrderDiscount: promotions.firstOrderEnabled ? Number(promotions.firstOrderDiscount) || 0 : 0,
  };
}
