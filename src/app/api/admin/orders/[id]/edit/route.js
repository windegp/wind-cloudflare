// ============================================
// ✏️ ADMIN ORDER EDIT API — تعديل طلب (زي Shopify)
// ============================================
//
// تعديل طلبات WIND من لوحة التحكم. كل القواعد تُفرض هنا في
// السيرفر — الواجهة إخفاء فقط، ولا يُقبل أي سعر من المتصفح.
//
//   POST /api/admin/orders/[id]/edit
//     body: { baseVersion, lines, customer?, promoCode?, offerGiftSelections?,
//             customerChoiceGiftSelections?, orderDiscount?,
//             manualTotal?, manualTotalReason?, reason?,
//             confirmOnlineSettlement?, preview? }
//     customer: { name?, phone?, alternatePhone?, email?, address1?,
//                 address2?, city?, province? } — بيانات العميل بس،
//                 الحقول الغايبة ما بتتغيّرش.
//     -> { success, order, oldTotal, newTotal, settlement, settlementAmount }
//     preview=true -> { success, preview: {...} } بلا أي كتابة.
//
// إعادة الحساب (قرار المالك): الطلب المعدَّل يُحسب كأنه طلب جديد
// تمامًا — نفس دالة التشيك آوت الحيّة createServerCheckoutQuote
// تُستدعى كما هي (بلا أي تعديل في كود التشيك آوت/الدفع)، فتُطبَّق
// العروض والشحن والحدود الشغّالة وقت التعديل. لا توجد سطور عرض
// مجمّدة: سطور الهدايا تُشتق من جديد في كل حفظ/معاينة.
//
// البوابات (بالترتيب، fail-closed):
//   1. صلاحية orders.edit (المالك + الأدمن + موظف الطلبات).
//   2. طلبات WIND فقط (data_source === "WIND_Web").
//   3. الحالة "لم يتم التجهيز" فقط.
//   4. حارس Magex: مستند فيه magexSubmittedAt/magexShipmentId يُرفض.
//   5. baseVersion يطابق نسخة المستند الحالية (شرط تفاؤلي) + نفس
//      الشرط عند الكتابة (currentDocument.updateTime).
//   6. بلا Bundle. سطر مدفوع واحد على الأقل.
//   7. الأسعار الحالية فقط (من الـ quote) — لا أسعار من المتصفح.
//   8. خصومات الموظف اليدوية (سطر/طلب) فوق نتيجة الـ quote، بلا سقف
//      (قرار المالك)؛ التجاوز اليدوي للإجمالي يبقى: مالك/أدمن، سبب
//      إجباري، خصم فقط، سقف 200 ج.م.
//   9. الشحن المجاني بالحد يُعاد تقييمه بعد كل الخصومات (بما فيها
//      اليدوية) — مثل الموقع.
//  10. بيانات العميل (الاسم، الهاتف، العنوان، المدينة، المحافظة،
//      الإيميل) قابلة للتعديل في نفس المسار؛ القطع مش جزء من التعديل
//      ده. المحافظة الجديدة بتدخل في حساب الشحن والـ quote، فتغييرها
//      بيعيد تسعير الشحن زي أي فرق إجمالي تاني.
//  11. المدفوع أونلاين قابل للتعديل، لكن أي فرق في الإجمالي يتطلب
//      confirmOnlineSettlement=true (تسوية يدوية: رد/تحصيل الفرق)
//      وتُسجَّل في سجل التدقيق. لا يُمس أي كود دفع.
//
// لا يُمس هنا: checkout، الدفع، الإشعارات، fb-track، العدّادات،
// ولا يُنشأ طلب جديد أو يُستهلك برومو كود (الكود المدخل يُقيَّم فقط).

import { NextResponse } from "next/server";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { AUDIT_COLLECTION } from "@/lib/adminWrites";
import { CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { SHIPPING_COST, FREE_SHIPPING_THRESHOLD } from "@/lib/constants";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import {
  BostaError,
  bostaStateAllowsEdit,
  buildBostaDeliveryUpdate,
  updateBostaDelivery,
} from "@/lib/bostaSend";
import { bostaStateLabel } from "@/lib/bostaWebhook";
import { storedBostaArea } from "@/lib/bostaZones";
import { getVariantBehavior } from "@/lib/inventoryHelpers";
import { isOfferLive } from "@/lib/offerEngine";
import { resolveOrderDocId } from "@/lib/orderDocId";
import {
  MAX_EDIT_LINES,
  MAX_QTY_PER_LINE,
  buildOriginalAutoGiftSelections,
  buildOriginalSelectGiftSelections,
  diffLines,
  discountPerUnit,
  hasBundleLine,
  isGiftLine,
  lineKey,
  lineQuantity,
  normalizeText,
  round2,
  settlementType,
  toAmount,
  validateCustomerEdit,
  validateManualOverride,
} from "@/lib/orderEdit";
import {
  CheckoutQuoteError,
  createServerCheckoutQuote,
} from "@/lib/serverCheckoutPricing";
import { isFreeShippingThresholdMet } from "@/lib/shippingCalculations";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

function fail(error, status, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status });
}

// خطأ بوسطة: الكود زي ما هو، والتفاصيل (رمز الخطأ عندهم، الحالة) للواجهة.
function bostaFail(error, extra = {}) {
  if (error instanceof BostaError) {
    return fail(error.code, error.status, { ...error.details, ...extra });
  }
  console.error("[admin/orders/:id/edit] bosta push failed:", error?.message || error);
  return fail("bosta_update_failed", 502, extra);
}

// تعديل بيانات العميل على شحنة بوسطة قائمة: PUT على نفس رقم التتبع.
// بيرجّع { pushed } لما مفيش فشل: pushed=true بس لو الـPUT اتبعت وبوسطة
// رجّعت نجاح، وpushed=false لو الطلب مالهوش رقم تتبع أصلًا. وبيرجّع
// { failure: NextResponse } عند الفشل (وما بيتكتبش أي حاجة محليًا).
async function pushCustomerToBosta(order, effectiveCustomer) {
  const tracking = String(order?.bostaTrackingNumber || "").trim();
  if (!tracking) return { pushed: false };
  const apiKey = process.env.BOSTA_API_KEY;
  if (!apiKey) return { failure: fail("bosta_not_configured", 500) };
  // منطقة بوسطة المحفوظة وقت الإنشاء — نفس القيم اللي الشحنة اتعملت بيها،
  // مفيش تخمين لـdistrictId من نص العنوان.
  const area = storedBostaArea(order);
  if (!area) return { failure: fail("bosta_area_unknown", 409) };
  const state = Number(order?.bostaState) || null;
  if (!bostaStateAllowsEdit(state)) {
    return {
      failure: fail("bosta_update_rejected", 409, {
        bostaState: state,
        bostaStateLabel: bostaStateLabel(state),
      }),
    };
  }
  // نفس حقول الإنشاء: النص من بيانات العميل الجديدة، والجغرافيا من المنطقة.
  const orderForBosta = {
    ...order,
    "Billing Name": effectiveCustomer.name,
    Phone: effectiveCustomer.phone,
    Email: effectiveCustomer.email,
    "Shipping Address1": effectiveCustomer.address1,
    "Shipping Address2": effectiveCustomer.address2,
    "Shipping City": effectiveCustomer.city,
    "Shipping Province": effectiveCustomer.province,
  };
  let payload;
  try {
    payload = buildBostaDeliveryUpdate(orderForBosta, area);
  } catch (error) {
    return {
      failure: bostaFail(error, { bostaState: state, bostaStateLabel: bostaStateLabel(state) }),
    };
  }
  try {
    await updateBostaDelivery(tracking, payload, { apiKey });
  } catch (error) {
    return {
      failure: bostaFail(error, { bostaState: state, bostaStateLabel: bostaStateLabel(state) }),
    };
  }
  return { pushed: true };
}

function authError(auth) {
  return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
}

// جلب منتج من Firestore عبر Service Account: بالمعرّف أولًا، ثم بالـ handle.
// (يُستخدم فقط لفحص التوافر عند إضافة سطر أو زيادة كمية — Phase 4.)
async function resolveProduct(productId, productHandle) {
  const ids = [
    ...new Set(
      [productId, productHandle]
        .filter((v) => v != null && String(v).trim())
        .map(String),
    ),
  ];
  for (const id of ids) {
    const doc = await serverOrderStore.getData("products", id);
    if (doc) return { ...doc, id };
  }
  for (const handle of ids) {
    const rows = await serverOrderStore.query("products", {
      filters: [{ field: "handle", op: "EQUAL", value: handle }],
      limit: 1,
    });
    if (rows.length) return { ...rows[0].data, id: rows[0].id };
  }
  return null;
}

// مطابقة variant باللون والمقاس (نصوص، بأي ترتيب لـ option1/option2).
function findVariant(product, color, size) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (!variants.length) return { variant: null, hasVariants: false };
  const c = normalizeText(color);
  const s = normalizeText(size);
  if (!c && !s) return { variant: null, hasVariants: true };
  const variant =
    variants.find((v) => {
      const first = normalizeText(v.option1Value);
      const second = normalizeText(v.option2Value);
      const colorMatch = !c || first === c || second === c;
      const sizeMatch = !s || first === s || second === s;
      return colorMatch && sizeMatch;
    }) || null;
  return { variant, hasVariants: true };
}

// فحص التوافر: يرجع كود خطأ أو null.
function checkAvailability(variant, quantity) {
  const behavior = getVariantBehavior(variant?.inventoryStatus);
  if (!behavior.canPurchase) return "variant_not_purchasable";
  if (["IN_STOCK", "LOW_STOCK"].includes(behavior.status)) {
    const available = Number(variant.quantity);
    if (Number.isFinite(available) && quantity > available) {
      return "variant_insufficient_stock";
    }
  }
  return null;
}

function isValidDiscount(discount) {
  if (discount === null || discount === undefined) return true;
  if (typeof discount !== "object" || Array.isArray(discount)) return false;
  if (discount.type !== "percent" && discount.type !== "fixed") return false;
  const value = Number(discount.value);
  if (discount.type === "percent") {
    return Number.isFinite(value) && value > 0 && value <= 100;
  }
  return Number.isFinite(value) && value >= 0;
}

// عروض "العميل يختار الهدية" المؤهَّلة للسلة المعدَّلة — تُرجع للواجهة
// لتعرض منتقي الهدايا (الموظف يختار، بنفس قاعدة لون مختلف عن المدفوع).
function computeEligibleSelectGiftOffers(offers, cartItems, selectionsCount, now) {
  const live = (Array.isArray(offers) ? offers : []).filter(
    (offer) =>
      offer?.type === "buy_x_get_y_select_gift" &&
      offer.active === true &&
      offer.environment !== "preview" &&
      isOfferLive(offer, now),
  );
  const eligible = [];
  for (const offer of live) {
    const buyQty = Number(offer.config?.buyQty);
    const getQty = Number(offer.config?.getQty);
    if (!Number.isInteger(buyQty) || buyQty < 1 || !Number.isInteger(getQty) || getQty < 1) {
      continue;
    }
    const purchaseIds = new Set(
      (Array.isArray(offer.purchaseProductIds) ? offer.purchaseProductIds : []).map(String),
    );
    if (!purchaseIds.size) continue;
    const eligiblePurchaseQty = (Array.isArray(cartItems) ? cartItems : []).reduce(
      (sum, item) => {
        const identities = [item?.id, item?.productId, item?.handle, item?.productHandle]
          .filter((v) => v != null && String(v).trim() !== "")
          .map(String);
        if (!identities.some((identity) => purchaseIds.has(identity))) return sum;
        const qty = Number(item?.qty);
        return sum + (Number.isInteger(qty) && qty > 0 ? qty : 0);
      },
      0,
    );
    const requiredGiftQty = Math.floor(eligiblePurchaseQty / buyQty) * getQty;
    if (requiredGiftQty > 0) {
      eligible.push({
        id: String(offer.id),
        name: String(offer.name || "عرض اختيار هدية"),
        buyQty,
        getQty,
        requiredGiftQty,
        giftProductIds: (Array.isArray(offer.giftProductIds) ? offer.giftProductIds : []).map(String),
        satisfied: selectionsCount === requiredGiftQty,
      });
    }
  }
  return eligible;
}

export async function POST(request, { params }) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return authError(auth);

  const { id } = await params;
  const docId = resolveOrderDocId(id || "");

  let record;
  try {
    record = await serverOrderStore.get("Orders", docId);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "INVALID_ORDER_DOCUMENT_ID") {
      return fail("order_not_editable_source", 403);
    }
    console.error("[admin/orders/:id/edit] load failed:", error?.message || error);
    return fail("order_edit_failed", 500);
  }
  if (!record) return fail("order_not_found", 404);

  const order = record.data || {};
  const currentVersion = record.version;

  // ——— البوابات ———
  if (order.data_source !== "WIND_Web") {
    return fail("order_not_editable_source", 403);
  }
  const fulfillment = normalizeFulfillment(order["Fulfillment Status"]) || "unfulfilled";
  if (order.magexSubmittedAt || order.magexShipmentId) {
    return fail("order_already_with_shipper", 403);
  }
  const hasBostaShipment = Boolean(order.bostaTrackingNumber || order.bostaDeliveryId);
  const bostaState = Number(order.bostaState) || null;
  // التعديل الكامل (سطور/أسعار) قبل التجهيز بس. «جاهز للشحن» بيسمح
  // ببيانات العميل فقط، و«تم الشحن» بيسمح بيها كمان لو الشحنة عند بوسطة
  // وحالتها بتسمح بالتعديل — لأن الإرسال بيحوّل الحالة لـ«تم الشحن»، فمن
  // غير كده أي طلب عنده شحنة حقيقية مايتعدلش أبدًا.
  const shippedWithEditableBosta =
    fulfillment === "shipped" && hasBostaShipment && bostaStateAllowsEdit(bostaState);
  if (!["unfulfilled", "prepared"].includes(fulfillment) && !shippedWithEditableBosta) {
    return fail("order_not_editable_status", 403);
  }
  const customerOnly = fulfillment !== "unfulfilled";
  // طلب عنده شحنة بوسطة ومعاه تعديل كامل = أسعار/سطور مش ممكن تتزامن مع
  // بوسطة، فالرفض صريح بدل اختلاف صامت بين النظامين.
  if (hasBostaShipment && !customerOnly) {
    return fail("order_already_with_shipper", 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return fail("invalid_edit_payload", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_edit_payload", 400);
  }
  const previewMode = body.preview === true;

  // الشرط التفاؤلي: الصفحة التي حُمّلت قبل تعديل آخر تُرفض.
  if (
    typeof body.baseVersion !== "string" ||
    !body.baseVersion ||
    body.baseVersion !== currentVersion
  ) {
    return fail("order_write_conflict", 409);
  }

  const customerEdit = validateCustomerEdit(order, body.customer);
  if (customerEdit.error) return fail(customerEdit.error, 400);

  if (customerOnly) {
    // بيانات العميل بس: السطور والأسعار وحالة الطلب وحساب الشحن ما
    // بيتلمسوش خالص في المسار ده.
    if (
      Array.isArray(body.lines) ||
      body.promoCode ||
      body.orderDiscount ||
      body.manualTotal != null ||
      body.offerGiftSelections ||
      body.customerChoiceGiftSelections
    ) {
      return fail("order_edit_customer_only", 409);
    }
    if (customerEdit.changes.length === 0) {
      return fail("order_edit_no_customer_changes", 400);
    }
    // المحافظة هي مدخل الشحن في التسعير ومنطقة بوسطة معاها مربوطة بالعنوان
    // القديم: تغييرها في طلب متجهّز يحتاج إلغاء الشحنة وإعادة إنشاء.
    if (customerEdit.patch["Shipping Province"] !== undefined) {
      return fail("order_edit_shipping_area_locked", 409);
    }
    if (previewMode) {
      return NextResponse.json({
        success: true,
        preview: { customerOnly: true, customer: customerEdit.effective, changes: customerEdit.changes },
      });
    }
    // بوسطة الأول: لو رفضت أو فشلت، ما بنكتبش التعديل محليًا أبدًا.
    const bostaResult = await pushCustomerToBosta(order, customerEdit.effective);
    if (bostaResult.failure) return bostaResult.failure;
    // العلم بيتسجل على اللي حصل فعلًا: PUT اتبعت وبوسطة رجّعت نجاح.
    const bostaUpdated = bostaResult.pushed === true;

    const nowStamp = getCairoTimestamp();
    // ── تصحيح الهاتف: تلات مستندات، commit واحد ─────────────────────
    // الهاتف بيتقرا من مكانين مختلفين: `Orders` (الواتساب، استعلام الحساب،
    // فرع التتبع غير الـdurable) و`WindCheckoutAttempts` (مرجع التتبع للطلب
    // الـdurable). تعديل واحد من غير التاني بيخلي التتبع يرفض طلبًا موجودًا.
    // وكل تصحيح على طلب حقيقي بيتسجل في سجل التدقيق في نفس الـcommit:
    // إما يتكتبوا كلهم أو ما يحصلش حاجة.
    const nextPhone = typeof customerEdit.patch.Phone === "string" ? customerEdit.patch.Phone : "";
    const phoneAudit = nextPhone
      ? {
          action: "customer_phone",
          orderId: docId,
          field: "Phone",
          from: String(order.Phone ?? order["Shipping Phone"] ?? "") || null,
          to: nextPhone,
          adminUid: auth.uid,
          adminRole: auth.role || null,
          reason: String(body.reason || "").trim(),
          at: nowStamp,
          atMs: Date.now(),
          canonicalUpdated: false,
        }
      : null;
    let canonicalWrite = null;
    if (nextPhone) {
      const canonical = await serverOrderStore.get(CHECKOUT_ATTEMPTS, docId).catch(() => null);
      if (canonical) {
        // الخريطة كاملة مع الهاتف الجديد: `merge` على مفتاح `customer` بيستبدل
        // الخريطة كلها، فبنكتبها كاملة بعد قراءتها (بلا فقد أي حقل).
        const canonicalCustomer = canonical.data?.customer && typeof canonical.data.customer === "object"
          ? canonical.data.customer : {};
        canonicalWrite = {
          collection: CHECKOUT_ATTEMPTS, id: docId, version: canonical.version, merge: true,
          data: { customer: { ...canonicalCustomer, phone: nextPhone } },
        };
        phoneAudit.canonicalUpdated = true;
      }
    }
    const customerWrite = {
      ...customerEdit.patch,
      customerUpdatedAt: nowStamp,
      customerUpdatedBy: auth.uid,
      editHistory: [
        ...(Array.isArray(order.editHistory) ? order.editHistory : []),
        {
          at: nowStamp,
          by: auth.uid,
          byRole: auth.role,
          reason: String(body.reason || "").trim(),
          customerOnly: true,
          customerChanges: customerEdit.changes,
          recalculated: false,
          bostaUpdated,
        },
      ].slice(-50),
    };
    const customerWrites = [
      { collection: "Orders", id: docId, data: customerWrite, version: currentVersion, merge: true },
      ...(canonicalWrite ? [canonicalWrite] : []),
      ...(phoneAudit ? [{ collection: AUDIT_COLLECTION, id: `phone-${docId}-${phoneAudit.atMs}`,
        data: phoneAudit, merge: false }] : []),
    ];
    try {
      await serverOrderStore.commit(customerWrites);
    } catch (error) {
      if (error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT") {
        return fail("order_write_conflict", 409);
      }
      console.error("[admin/orders/:id/edit] customer-only commit failed:", error?.message || error);
      return fail("order_edit_failed", 500);
    }
    let freshOrder = { id: docId, ...order, ...customerWrite, _version: null };
    try {
      const fresh = await serverOrderStore.get("Orders", docId);
      if (fresh) freshOrder = { id: docId, ...fresh.data, _version: fresh.version };
    } catch {
      // الرد بالبيانات المكتوبة كافٍ.
    }
    return NextResponse.json({
      success: true,
      order: freshOrder,
      customerOnly: true,
      bostaUpdated,
      customerChanges: customerEdit.changes,
    });
  }

  const clientLines = body.lines;
  if (!Array.isArray(clientLines) || clientLines.length < 1 || clientLines.length > MAX_EDIT_LINES) {
    return fail("invalid_edit_payload", 400);
  }
  for (const line of clientLines) {
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      return fail("invalid_edit_payload", 400);
    }
    const qty = Number(line.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_LINE) {
      return fail("invalid_edit_payload", 400);
    }
    if (
      (line.productId == null || String(line.productId).trim() === "") &&
      (line.productHandle == null || String(line.productHandle).trim() === "")
    ) {
      return fail("invalid_edit_payload", 400);
    }
    if (hasBundleLine(line)) return fail("order_has_bundle", 403);
    if (!isValidDiscount(line.lineDiscount ?? null)) {
      return fail("invalid_edit_payload", 400);
    }
  }
  if (!isValidDiscount(body.orderDiscount ?? null)) {
    return fail("invalid_edit_payload", 400);
  }
  // اختيارات الهدايا: أنواع صالحة فقط — الـ quote نفسه يتحقق من المحتوى.
  if (
    body.offerGiftSelections !== undefined &&
    body.offerGiftSelections !== null &&
    (typeof body.offerGiftSelections !== "object" || Array.isArray(body.offerGiftSelections))
  ) {
    return fail("invalid_edit_payload", 400);
  }
  if (
    body.customerChoiceGiftSelections !== undefined &&
    body.customerChoiceGiftSelections !== null &&
    !Array.isArray(body.customerChoiceGiftSelections)
  ) {
    return fail("invalid_edit_payload", 400);
  }

  // ——— بيانات العميل ———
  // بتتحقق هنا قبل الـ quote لأن المحافظة بتغيّر الشحن، والإيميل/الهاتف
  // بيدخلوا في فحص أول طلب. الحقول اللي ما اتغيّرتش ما بتتفحصش.

  const originalLines = Array.isArray(order.lineItems) ? order.lineItems : [];
  const paidOriginal = originalLines.filter((l) => !isGiftLine(l));
  if (paidOriginal.some(hasBundleLine)) return fail("order_has_bundle", 403);

  const originalQtyByKey = new Map();
  for (const line of paidOriginal) {
    const key = lineKey(line);
    originalQtyByKey.set(key, (originalQtyByKey.get(key) || 0) + lineQuantity(line));
  }

  // ——— فحص التوافر للسطور الجديدة أو المزادة (قبل التسعير) ———
  try {
    for (const clientLine of clientLines) {
      const key = lineKey(clientLine);
      const quantity = Number(clientLine.quantity);
      const before = originalQtyByKey.get(key) || 0;
      if (quantity <= before) continue;
      const product = await resolveProduct(clientLine.productId, clientLine.productHandle);
      if (!product) return fail("product_not_found", 400);
      const { variant, hasVariants } = findVariant(
        product,
        clientLine.selectedColor,
        clientLine.selectedSize,
      );
      if (hasVariants && !variant) return fail("variant_not_found", 400);
      if (variant) {
        const availabilityError = checkAvailability(variant, quantity);
        if (availabilityError) return fail(availabilityError, 409);
      }
    }
  } catch (error) {
    if (error instanceof OrderStoreError) {
      console.error("[admin/orders/:id/edit] product lookup failed:", error?.message || error);
      return fail("order_edit_failed", 500);
    }
    throw error;
  }

  // ——— توافر هدايا العروض ———
  // قرار المالك: اختيار العميل الأصلي للهدية (لون/مقاس) يُحفظ كما هو حتى لو
  // نفد مخزونه الآن — القطعة قد تكون جُهزت للعميل فعلًا، والتعديل على أي
  // بند آخر لا يجوز أن يسقطها. لذلك الاختيار الأصلي بلا تغيير لا يُفحص
  // مخزونه أبدًا. أي اختيار جديد أو مغيَّر من الموظف يُفحص توافره كاملاً.
  // والأصلي الذي حُذف منتجه/متغيّره نهائيًا يفشل برسالة واضحة هنا بدل أن
  // يُسقطه محرك الأسعار بصمت (هدايا الاختيار تُسقط silently عند عدم التطابق).
  try {
    const originalAutoGifts = buildOriginalAutoGiftSelections(originalLines);
    const originalChoiceBySelectionId = new Map(
      buildOriginalSelectGiftSelections(originalLines).map((g) => [g.selectionId, g]),
    );
    const checkGiftSelection = async (productId, productHandle, color, size, existenceOnly) => {
      const product = await resolveProduct(productId, productHandle);
      if (!product) return fail("gift_product_not_found", 409);
      const { variant, hasVariants } = findVariant(product, color, size);
      if (hasVariants && !variant) return fail("gift_variant_not_found", 409);
      if (variant && !existenceOnly) {
        const availabilityError = checkAvailability(variant, 1);
        if (availabilityError) return fail(availabilityError, 409);
      }
      return null;
    };
    if (
      body.offerGiftSelections !== undefined &&
      body.offerGiftSelections !== null &&
      typeof body.offerGiftSelections === "object" &&
      !Array.isArray(body.offerGiftSelections)
    ) {
      for (const [key, selection] of Object.entries(body.offerGiftSelections)) {
        if (!selection || typeof selection !== "object") continue;
        const color = String(selection.selectedColor || "");
        const size = String(selection.selectedSize || "");
        const original = originalAutoGifts[key];
        const unchanged =
          original &&
          normalizeText(original.selectedColor) === normalizeText(color) &&
          normalizeText(original.selectedSize) === normalizeText(size);
        if (unchanged) continue; // اختيار العميل الأصلي — يُحفظ بلا فحص مخزون
        const error = await checkGiftSelection(
          selection.productId,
          selection.productHandle,
          color,
          size,
          false,
        );
        if (error) return error;
      }
    }
    if (Array.isArray(body.customerChoiceGiftSelections)) {
      for (const selection of body.customerChoiceGiftSelections) {
        if (!selection || typeof selection !== "object") continue;
        const color = String(selection.selectedColor || "");
        const size = String(selection.selectedSize || "");
        const original = originalChoiceBySelectionId.get(String(selection.selectionId || ""));
        const unchanged =
          original &&
          String(original.id) === String(selection.id ?? "") &&
          normalizeText(original.selectedColor) === normalizeText(color) &&
          normalizeText(original.selectedSize) === normalizeText(size);
        // الأصلي: وجود المنتج/المتغير فقط (حتى لا يُسقط silently)؛ غيره: توافر كامل.
        const error = await checkGiftSelection(
          selection.id,
          selection.productHandle,
          color,
          size,
          Boolean(unchanged),
        );
        if (error) return error;
      }
    }
  } catch (error) {
    if (error instanceof OrderStoreError) {
      console.error("[admin/orders/:id/edit] gift availability lookup failed:", error?.message || error);
      return fail("order_edit_failed", 500);
    }
    throw error;
  }

  // ——— إعادة الحساب كطلب جديد: نفس دالة التشيك آوت، كما هي ———
  // الصورة تُمرَّر مثل سلة الموقع بالظبط: محرك الأسعار يفضّل صورة السطر
  // (صورة اللون المختار) وإلا يسقط على الصورة الافتراضية للمنتج.
  const cartItems = clientLines.map((line) => ({
    id: String(line.productId || line.productHandle),
    productId: String(line.productId || ""),
    productHandle: String(line.productHandle || ""),
    selectedColor: String(line.selectedColor || ""),
    selectedSize: String(line.selectedSize || ""),
    qty: Number(line.quantity),
    image: String(line.image || ""),
  }));

  const governorate = String(customerEdit.effective.province || "");
  const promoCode = String(body.promoCode || "").trim();

  let quote;
  try {
    quote = await createServerCheckoutQuote({
      cartItems,
      governorate,
      customerEmail: String(customerEdit.effective.email || ""),
      customerPhone: String(customerEdit.effective.phone || ""),
      promoCode,
      offerGiftSelections: body.offerGiftSelections ?? undefined,
      customerChoiceGiftSelections: body.customerChoiceGiftSelections ?? undefined,
      offersEnvironment: "production",
    });
  } catch (error) {
    if (error instanceof CheckoutQuoteError) {
      return NextResponse.json(
        { success: false, error: "quote_rejected", message: error.message },
        { status: error.status || 400 },
      );
    }
    console.error("[admin/orders/:id/edit] quote failed:", error?.message || error);
    return fail("order_edit_failed", 500);
  }

  // ——— خصومات الموظف على السطور (فوق نتيجة الـ quote؛ سطور الهدايا لا تُخصم) ———
  // المطابقة بالـ handle أولًا (مستقر بين سطر العميل وسطر الـ quote)، ثم المعرّف.
  const staffMatchKey = (line) =>
    [
      normalizeText(line?.productHandle || line?.handle || line?.productId),
      normalizeText(line?.selectedColor),
      normalizeText(line?.selectedSize),
    ].join("|");
  const lineDiscountByKey = new Map();
  for (const line of clientLines) {
    if (line.lineDiscount && line.lineDiscount.type) {
      lineDiscountByKey.set(staffMatchKey(line), line.lineDiscount);
    }
  }
  let staffLineDiscountTotal = 0;
  const finalLines = (Array.isArray(quote.lineItems) ? quote.lineItems : []).map((line) => {
    if (isGiftLine(line)) return line;
    const discount = lineDiscountByKey.get(staffMatchKey(line));
    if (!discount) return line;
    const perUnit = discountPerUnit(line.price, discount);
    if (perUnit === null || perUnit <= 0) return line;
    const qty = lineQuantity(line);
    staffLineDiscountTotal = round2(staffLineDiscountTotal + perUnit * qty);
    return {
      ...line,
      price: round2(toAmount(line.price) - perUnit),
      staffUnitDiscount: perUnit,
    };
  });

  // ——— خصم الموظف على مستوى الطلب (فوق خصومات السطور) ———
  let orderDiscountAmount = 0;
  const staffBase = round2(quote.subtotal - staffLineDiscountTotal);
  if (body.orderDiscount && body.orderDiscount.type) {
    if (body.orderDiscount.type === "percent") {
      orderDiscountAmount = round2((staffBase * Number(body.orderDiscount.value)) / 100);
    } else {
      const fixed = toAmount(body.orderDiscount.value);
      if (fixed > staffBase) return fail("invalid_edit_payload", 400);
      orderDiscountAmount = round2(fixed);
    }
  }

  // ——— الشحن: يُعاد تقييم حد الشحن المجاني بعد كل الخصومات (بما فيها اليدوية) ———
  let promotions = {};
  try {
    const settings = await serverOrderStore.getData("settings", "siteSettings");
    promotions = settings?.promotions || {};
  } catch {
    promotions = {};
  }
  const shippingCostByGovernorate = promotions.shippingCostByGovernorate || {};
  const governorateCost = Math.max(
    0,
    Number(shippingCostByGovernorate[governorate] ?? promotions.shippingCost ?? SHIPPING_COST) || 0,
  );
  const freeShippingThreshold = Math.max(
    0,
    Number(promotions.freeShippingThreshold ?? FREE_SHIPPING_THRESHOLD) || 0,
  );
  const discountsSoFar = round2(quote.discount + staffLineDiscountTotal + orderDiscountAmount);
  const thresholdNowMet = isFreeShippingThresholdMet(
    quote.subtotal,
    discountsSoFar,
    freeShippingThreshold,
  );
  const freeOnlyByThreshold =
    quote.shipping === 0 &&
    quote.freeShippingByThreshold === true &&
    !quote.freeShippingByPromo &&
    !quote.freeShippingByBundle &&
    !quote.freeShippingByRule;
  let shipping = quote.shipping;
  if (quote.shipping > 0 && thresholdNowMet) {
    shipping = 0;
  } else if (freeOnlyByThreshold && !thresholdNowMet) {
    shipping = governorateCost;
  }

  const computedTotal = round2(
    Math.max(0, quote.subtotal - discountsSoFar + shipping),
  );

  // التجاوز اليدوي (مالك/أدمن فقط، سبب إجباري، خصم فقط، سقف 200).
  const manualError = validateManualOverride({
    manualTotal: body.manualTotal ?? null,
    computedTotal,
    reason: body.manualTotalReason,
    role: auth.role,
  });
  if (manualError) {
    return fail(manualError, manualError === "manual_override_forbidden" ? 403 : 400);
  }
  const hasManualOverride =
    body.manualTotal !== undefined && body.manualTotal !== null && body.manualTotal !== "";
  const finalTotal = hasManualOverride
    ? round2(toAmount(body.manualTotal))
    : computedTotal;
  const manualAdjustment = round2(computedTotal - finalTotal);

  const paymentMethod = String(order["Payment Method"] || "");
  const isOnline = normalizeText(paymentMethod) !== "cod";
  const oldTotal = round2(toAmount(order.Total));
  const settlement = settlementType(paymentMethod, oldTotal, finalTotal);
  const settlementAmount = round2(Math.abs(finalTotal - oldTotal));

  // ——— عروض اختيار الهدية المؤهَّلة (لمنتقي الهدايا في الواجهة) ———
  let eligibleSelectGiftOffers = [];
  try {
    const offerRows = await serverOrderStore.query("offers", {
      filters: [{ field: "active", op: "EQUAL", value: true }],
      limit: 100,
    });
    const offers = offerRows.map((row) => ({ id: row.id, ...row.data }));
    eligibleSelectGiftOffers = computeEligibleSelectGiftOffers(
      offers,
      quote.cartItems,
      Array.isArray(body.customerChoiceGiftSelections)
        ? body.customerChoiceGiftSelections.length
        : 0,
      new Date(),
    );
  } catch {
    eligibleSelectGiftOffers = [];
  }

  const previewPayload = {
    lineItems: finalLines,
    subtotal: round2(
      finalLines.reduce((sum, line) => sum + toAmount(line.price) * lineQuantity(line), 0),
    ),
    engineDiscount: round2(quote.discount),
    staffLineDiscountTotal,
    orderDiscountAmount,
    manualAdjustment,
    discountAmount: round2(discountsSoFar + manualAdjustment),
    shipping,
    freeShipping: shipping === 0,
    computedTotal,
    total: finalTotal,
    oldTotal,
    settlement,
    settlementAmount,
    isOnline,
    discountLines: Array.isArray(quote.discountLines) ? quote.discountLines : [],
    appliedPromo: quote.appliedPromo
      ? { code: quote.appliedPromo.code || null, freeShipping: Boolean(quote.appliedPromo.freeShipping) }
      : null,
    appliedOffer: quote.appliedOffer
      ? { id: quote.appliedOffer.id || null, name: quote.appliedOffer.name || "" }
      : null,
    customerChoiceGiftStatus: quote.customerChoiceGiftStatus || null,
    eligibleSelectGiftOffers,
    customer: customerEdit.effective,
    customerChanges: customerEdit.changes,
  };

  if (previewMode) {
    return NextResponse.json({ success: true, preview: previewPayload });
  }

  // المدفوع أونلاين: أي فرق في الإجمالي يحتاج تأكيد تسوية يدوية صريح.
  if (isOnline && settlementAmount > 0 && body.confirmOnlineSettlement !== true) {
    return fail("online_settlement_confirmation_required", 400);
  }

  // ——— الكتابة ———
  const cairoNow = getCairoTimestamp();
  const changes = diffLines(originalLines, finalLines);
  const staffDiscountLabels = [];
  if (staffLineDiscountTotal > 0) staffDiscountLabels.push("خصم يدوي على سطور");
  if (orderDiscountAmount > 0) staffDiscountLabels.push("خصم يدوي على الطلب");
  if (manualAdjustment > 0) staffDiscountLabels.push("تجاوز يدوي للإجمالي");
  const engineLabels = (Array.isArray(quote.discountLines) ? quote.discountLines : []).map(
    (line) => line.label,
  );
  const historyEntry = {
    at: cairoNow,
    by: auth.uid,
    byRole: auth.role,
    reason: String(body.reason || "").trim(),
    oldTotal,
    newTotal: finalTotal,
    oldSubtotal: round2(toAmount(order.Subtotal)),
    newSubtotal: previewPayload.subtotal,
    oldShipping: round2(toAmount(order.Shipping)),
    newShipping: shipping,
    recalculated: true,
    promoCode: promoCode || null,
    settlement,
    settlementAmount,
    ...(isOnline && settlementAmount > 0 ? { onlineSettlementConfirmed: true } : {}),
    linesAdded: changes.added,
    linesRemoved: changes.removed,
    linesChanged: changes.changed,
    ...(customerEdit.changes.length > 0 ? { customerChanges: customerEdit.changes } : {}),
    ...(hasManualOverride
      ? {
          manualOverride: {
            amount: manualAdjustment,
            reason: String(body.manualTotalReason || "").trim(),
          },
        }
      : {}),
  };
  const editHistory = [
    ...(Array.isArray(order.editHistory) ? order.editHistory : []),
    historyEntry,
  ].slice(-50);

  const writeData = {
    ...customerEdit.patch,
    ...(customerEdit.changes.length > 0
      ? { customerUpdatedAt: cairoNow, customerUpdatedBy: auth.uid }
      : {}),
    lineItems: finalLines,
    Subtotal: previewPayload.subtotal,
    Shipping: shipping,
    Total: finalTotal,
    "Free Shipping Applied": shipping === 0,
    "Discount Amount": previewPayload.discountAmount,
    "Discount Label": [...engineLabels, ...staffDiscountLabels].filter(Boolean).join(" + "),
    "Discount Breakdown": [
      ...(Array.isArray(quote.discountLines) ? quote.discountLines : []),
      ...staffDiscountLabels.map((label) => ({ source: "staff", label })),
    ],
    "Original Subtotal": round2(toAmount(quote.originalSubtotal)),
    "Product Discount Total": round2(toAmount(quote.productDiscountTotal)),
    editHistory,
    "Edit Context": {
      recalculated: true,
      offersEnvironment: "production",
      promoCode: promoCode || null,
      settlement,
      settlementAmount,
    },
    ...(hasOrderDiscount(body)
      ? {
          "Edit Discount": {
            type: String(body.orderDiscount.type),
            value: Number(body.orderDiscount.value),
            amount: orderDiscountAmount,
            label: "خصم يدوي على الطلب",
          },
        }
      : {}),
    ...(hasManualOverride
      ? {
          "Manual Total Override": {
            amount: manualAdjustment,
            reason: String(body.manualTotalReason || "").trim(),
            by: auth.uid,
            at: cairoNow,
          },
        }
      : {}),
  };

  try {
    await serverOrderStore.commit([
      { collection: "Orders", id: docId, data: writeData, version: currentVersion, merge: true },
    ]);
  } catch (error) {
    if (error instanceof OrderStoreError && error.code === "ORDER_WRITE_CONFLICT") {
      return fail("order_write_conflict", 409);
    }
    console.error("[admin/orders/:id/edit] commit failed:", error?.message || error);
    return fail("order_edit_failed", 500);
  }

  // إعادة القراءة لردّ الطلب المحدَّث بنسخته الجديدة.
  let updated = { id: docId, ...order, ...writeData, _version: null };
  try {
    const fresh = await serverOrderStore.get("Orders", docId);
    if (fresh) updated = { id: docId, ...fresh.data, _version: fresh.version };
  } catch {
    // الرد بالبيانات المكتوبة كافٍ؛ النسخة تُحدَّث عند إعادة التحميل.
  }

  return NextResponse.json({
    success: true,
    order: updated,
    oldTotal,
    newTotal: finalTotal,
    settlement,
    settlementAmount,
    preview: previewPayload,
  });
}

function hasOrderDiscount(body) {
  return Boolean(body?.orderDiscount?.type);
}
