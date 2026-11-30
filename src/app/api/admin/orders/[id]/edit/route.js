// ============================================
// ✏️ ADMIN ORDER EDIT API — تعديل طلب (زي Shopify)
// ============================================
//
// تعديل طلبات WIND من لوحة التحكم. كل القواعد تُفرض هنا في
// السيرفر — الواجهة إخفاء فقط، ولا يُقبل أي سعر من المتصفح.
//
//   POST /api/admin/orders/[id]/edit
//     body: { baseVersion, lines, orderDiscount?, manualTotal?, manualTotalReason?, reason? }
//     -> { success, order, oldTotal, newTotal, settlement }
//
// البوابات (بالترتيب، fail-closed):
//   1. صلاحية orders.edit (المالك + الأدمن + موظف الطلبات).
//   2. طلبات WIND فقط (data_source === "WIND_Web").
//   3. الحالة "لم يتم التجهيز" فقط.
//   4. حارس Magex: مستند فيه magexSubmittedAt/magexShipmentId يُرفض
//      (والحالة نفسها تغطي المُرسَل فعليًا — المراقبة تقلب الحالة
//      إلى "تم الشحن" فور الإرسال).
//   5. baseVersion يطابق نسخة المستند الحالية (شرط تفاؤلي).
//   6. بلا Bundle، بلا تعديل لسطور العرض (تُنقل حرفيًا)، سطر مدفوع
//      واحد على الأقل يبقى.
//   7. المدفوع أونلاين يُعدَّل فقط لو الإجمالي لم يتغيّر.
//   8. التجاوز اليدوي: مالك/أدمن فقط، سبب إجباري، خصم فقط، سقف 200 ج.م.
//   9. التوافر: كل سطر جديد (أو زيادة كمية) يُفحص variant + كمية.
//
// الكتابة بـ serverOrderStore.commit مع شرط النسخة (updateTime) —
// أي تعارض متزامن يرجع 409. لا كتابة من المتصفح إطلاقًا.
//
// لا يُمس هنا: checkout، الدفع، الإشعارات، fb-track، العدّادات.

import { NextResponse } from "next/server";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { normalizeFulfillment } from "@/lib/fulfillmentStatus";
import { getVariantBehavior } from "@/lib/inventoryHelpers";
import { resolveOrderDocId } from "@/lib/orderDocId";
import {
  MAX_EDIT_LINES,
  MAX_QTY_PER_LINE,
  computeEditTotals,
  diffLines,
  isOfferBenefitLine,
  hasBundleLine,
  lineKey,
  lineNet,
  lineQuantity,
  normalizeText,
  round2,
  settlementType,
  toAmount,
  validateManualOverride,
} from "@/lib/orderEdit";
import { OrderStoreError, serverOrderStore } from "@/lib/serverOrderStore";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";

export const dynamic = "force-dynamic";

function fail(error, status) {
  return NextResponse.json({ success: false, error }, { status });
}

function authError(auth) {
  return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);
}

function money(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value !== "string") return NaN;
  const parsed = Number.parseFloat(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}

// جلب منتج من Firestore عبر Service Account: بالمعرّف أولًا، ثم بالـ handle.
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
// الكمية تُفحص فقط للحالات المتتبعة كميًا؛ الطلب المسبق وإعادة
// التوفير قابلان للشراء بطبيعتهما ولا يُمنعان لكمية صفر.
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
  if (fulfillment !== "unfulfilled") {
    return fail("order_not_editable_status", 403);
  }
  if (order.magexSubmittedAt || order.magexShipmentId) {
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

  // الشرط التفاؤلي: الصفحة التي حُمّلت قبل تعديل آخر تُرفض.
  if (
    typeof body.baseVersion !== "string" ||
    !body.baseVersion ||
    body.baseVersion !== currentVersion
  ) {
    return fail("order_write_conflict", 409);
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
    if (isOfferBenefitLine(line)) return fail("offer_benefit_lines_locked", 400);
    if (!isValidDiscount(line.lineDiscount ?? null)) {
      return fail("invalid_edit_payload", 400);
    }
  }
  if (!isValidDiscount(body.orderDiscount ?? null)) {
    return fail("invalid_edit_payload", 400);
  }

  const originalLines = Array.isArray(order.lineItems) ? order.lineItems : [];
  const offerLines = originalLines.filter(isOfferBenefitLine);
  const paidOriginal = originalLines.filter((l) => !isOfferBenefitLine(l));
  if (paidOriginal.some(hasBundleLine)) return fail("order_has_bundle", 403);

  const originalByKey = new Map();
  for (const line of paidOriginal) {
    if (!originalByKey.has(lineKey(line))) originalByKey.set(lineKey(line), line);
  }
  const usedOriginalKeys = new Set();

  // ——— حلّ كل سطر: السعر من الطلب الأصلي للسطور الباقية، والسعر الحالي للجديد ———
  const resolvedPaid = [];
  try {
    for (const clientLine of clientLines) {
      const key = lineKey(clientLine);
      const quantity = Number(clientLine.quantity);
      const original = !usedOriginalKeys.has(key) ? originalByKey.get(key) : undefined;
      let unitPrice;
      let product = null;
      if (original) {
        usedOriginalKeys.add(key);
        // سعر الوحدة قبل خصم السطر (نفس إعادة البناء في الواجهة):
        // originalPrice إن وُجد، وإلا السعر المخزَّن.
        unitPrice = toAmount(
          original.originalPrice != null && toAmount(original.originalPrice) > 0
            ? original.originalPrice
            : original.price,
        );
        // زيادة الكمية عن الأصل تحتاج فحص توافر؛ نفس الكمية أو أقل لا تحتاجه.
        if (quantity > lineQuantity(original)) {
          product = await resolveProduct(
            original.productId || clientLine.productId,
            original.productHandle || clientLine.productHandle,
          );
          if (!product) return fail("product_not_found", 400);
          const { variant, hasVariants } = findVariant(
            product,
            clientLine.selectedColor ?? original.selectedColor,
            clientLine.selectedSize ?? original.selectedSize,
          );
          if (hasVariants && !variant) return fail("variant_not_found", 400);
          if (variant) {
            const availabilityError = checkAvailability(variant, quantity);
            if (availabilityError) return fail(availabilityError, 409);
          }
        }
      } else {
        product = await resolveProduct(clientLine.productId, clientLine.productHandle);
        if (!product) return fail("product_not_found", 400);
        const price = money(product.price);
        if (!Number.isFinite(price) || price <= 0) {
          return fail("product_price_invalid", 409);
        }
        unitPrice = price;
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
      const discount = clientLine.lineDiscount ?? null;
      resolvedPaid.push({
        clientLine,
        original: original || null,
        product,
        unitPrice,
        quantity,
        discount,
      });
    }
  } catch (error) {
    if (error instanceof OrderStoreError) {
      console.error("[admin/orders/:id/edit] product lookup failed:", error?.message || error);
      return fail("order_edit_failed", 500);
    }
    throw error;
  }

  // ——— إعادة الحساب (السيرفر فقط) ———
  const shippingAmount = toAmount(order.Shipping);
  const originalDiscountAmount = toAmount(order["Discount Amount"]);
  const totals = computeEditTotals({
    lines: resolvedPaid.map((r) => ({
      unitPrice: r.unitPrice,
      quantity: r.quantity,
      discount: r.discount,
    })),
    offerLines,
    shipping: shippingAmount,
    originalDiscountAmount,
    orderDiscount: body.orderDiscount ?? null,
  });
  if (!totals) return fail("invalid_edit_payload", 400);

  // التجاوز اليدوي (مالك/أدمن فقط، سبب إجباري، خصم فقط، سقف 200).
  const manualError = validateManualOverride({
    manualTotal: body.manualTotal ?? null,
    computedTotal: totals.total,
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
    : totals.total;
  const manualAdjustment = round2(totals.total - finalTotal);

  // المدفوع أونلاين: الإجمالي يجب ألا يتغيّر إطلاقًا.
  const paymentMethod = String(order["Payment Method"] || "");
  const oldTotal = round2(toAmount(order.Total));
  if (
    normalizeText(paymentMethod) !== "cod" &&
    round2(finalTotal) !== oldTotal
  ) {
    return fail("online_order_total_locked", 403);
  }

  // ——— بناء السطور الجديدة (ترتيب الأصل محفوظ؛ الجديد في الآخر) ———
  const matchedClientByKey = new Map();
  for (const r of resolvedPaid) {
    if (r.original) matchedClientByKey.set(lineKey(r.original), r);
  }
  const newLines = [];
  const appendedNew = [];
  for (const originalLine of originalLines) {
    if (isOfferBenefitLine(originalLine)) {
      newLines.push(originalLine);
      continue;
    }
    const r = matchedClientByKey.get(lineKey(originalLine));
    if (!r) continue; // سطر محذوف
    newLines.push(buildPaidLine(r));
  }
  for (const r of resolvedPaid) {
    if (!r.original) appendedNew.push(buildPaidLine(r));
  }
  newLines.push(...appendedNew);

  function buildPaidLine(r) {
    const { clientLine, original, product, unitPrice, quantity, discount } = r;
    const net = lineNet(unitPrice, quantity, discount);
    const base = original ? { ...original } : {};
    const title = String(
      original?.productTitle ||
        original?.title ||
        product?.title ||
        clientLine.productTitle ||
        clientLine.title ||
        "منتج",
    ).trim();
    const sizeLabel = String(
      clientLine.selectedSize ?? original?.selectedSize ?? "",
    ).trim();
    const line = {
      ...base,
      productId: String(
        clientLine.productId || original?.productId || product?.id || "",
      ),
      productHandle: String(
        clientLine.productHandle ||
          original?.productHandle ||
          product?.handle ||
          product?.id ||
          "",
      ),
      productTitle: title,
      name: sizeLabel ? `${title} - ${sizeLabel}` : title,
      price: net.effectiveUnitPrice,
      quantity,
      selectedColor: String(clientLine.selectedColor ?? original?.selectedColor ?? ""),
      selectedSize: sizeLabel,
      image: String(
        original?.image || product?.images?.[0] || product?.mainImage || "",
      ),
    };
    const compareAt = money(
      product?.compareAtPrice ?? original?.compareAtPrice ?? null,
    );
    line.compareAtPrice =
      Number.isFinite(compareAt) && compareAt > net.effectiveUnitPrice
        ? compareAt
        : null;
    if (net.discountPerUnit > 0) {
      line.unitDiscount = net.discountPerUnit;
      line.originalPrice = net.unitPrice;
    } else {
      delete line.unitDiscount;
      delete line.originalPrice;
    }
    return line;
  }

  // Original Subtotal / Product Discount Total بنفس صيغ صفحة التفاصيل.
  let originalSubtotal = 0;
  let productDiscountTotal = 0;
  for (const line of newLines) {
    const price = toAmount(line.price);
    const compare = toAmount(line.originalPrice ?? line.compareAtPrice);
    const originalUnit = Math.max(price, compare);
    const qty = lineQuantity(line);
    originalSubtotal = round2(originalSubtotal + originalUnit * qty);
    productDiscountTotal = round2(
      productDiscountTotal + Math.max(0, originalUnit - price) * qty,
    );
  }

  const originalLabel = String(order["Discount Label"] || "");
  const hasOrderDiscount = Boolean(body.orderDiscount?.type);
  const newDiscountLabel = hasOrderDiscount
    ? originalLabel
      ? `خصم يدوي على الطلب + ${originalLabel}`
      : "خصم يدوي على الطلب"
    : originalLabel;

  const cairoNow = getCairoTimestamp();
  const changes = diffLines(originalLines, newLines);
  const historyEntry = {
    at: cairoNow,
    by: auth.uid,
    byRole: auth.role,
    reason: String(body.reason || "").trim(),
    oldTotal,
    newTotal: finalTotal,
    oldSubtotal: round2(toAmount(order.Subtotal)),
    newSubtotal: totals.subtotal,
    linesAdded: changes.added,
    linesRemoved: changes.removed,
    linesChanged: changes.changed,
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
    lineItems: newLines,
    Subtotal: totals.subtotal,
    Total: finalTotal,
    "Discount Amount": totals.discountAmount,
    "Discount Label": newDiscountLabel,
    "Product Discount Total": productDiscountTotal,
    "Original Subtotal": originalSubtotal,
    editHistory,
    ...(hasOrderDiscount
      ? {
          "Edit Discount": {
            type: String(body.orderDiscount.type),
            value: Number(body.orderDiscount.value),
            amount: totals.orderDiscountAmount,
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
    settlement: settlementType(paymentMethod, oldTotal, finalTotal),
  });
}
