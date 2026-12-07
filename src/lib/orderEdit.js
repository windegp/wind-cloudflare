// ============================================
// ✏️ ORDER EDIT — منطق نقي مشترك (سيرفر + واجهة)
// ============================================
//
import { getOfferGiftSelectionKey } from "@/lib/offerEngine";
import { GOVERNORATE_BOSTA_CITY_IDS } from "@/lib/bostaAreaSearch";
import { isValidEgyptPhone, normalizeEgyptPhone } from "@/lib/bostaSend";
// دوال حسابية خالصة بلا أي اعتماد على المتصفح أو السيرفر،
// تُستخدم من مسار التعديل (مصدر الحقيقة عند الحفظ) ومن واجهة
// التعديل (للمعاينة الحية فقط). أي اختلاف بين المعاينة والحفظ
// يُحسم لصالح السيرفر دائمًا.
//
// القواعد المطبقة هنا (قرارات المالك):
//   - التعديل في "لم يتم التجهيز" فقط، طلبات WIND فقط.
//   - الإجماليات تُعاد حسابها كطلب جديد عبر createServerCheckoutQuote
//     (العروض والشحن الشغّالة وقت التعديل) — لا سطور عرض مجمّدة.
//   - خصومات الموظف اليدوية فوق نتيجة إعادة الحساب، بلا سقف.
//   - التجاوز اليدوي للإجمالي: خصم فقط، سقف 200 ج.م.، مالك/أدمن فقط، سبب إجباري.
//   - المدفوع أونلاين قابل للتعديل؛ فرق الإجمالي يُسوّى يدويًا (رد/تحصيل)
//     مع تأكيد إجباري قبل الحفظ وتسجيله في سجل التدقيق.

export const MANUAL_OVERRIDE_CAP_EGP = 200;
export const MAX_EDIT_LINES = 50;
export const MAX_QTY_PER_LINE = 100;

export function toAmount(value) {
  const parsed = Number(
    String(value ?? 0)
      .replace(/,/g, "")
      .replace(/[^\d.-]/g, ""),
  );
  return Number.isFinite(parsed) ? parsed : 0;
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function normalizeText(value) {
  return String(value ?? "").trim().toLowerCase();
}

// سطر ناتج عن عرض (هدية/مجانية/اختيار هدية): مقفول، يُنقل حرفيًا، لا يُعدَّل.
export function isOfferBenefitLine(line) {
  if (!line || typeof line !== "object") return false;
  return (
    line.isOfferBenefit === true ||
    line.isFree === true ||
    line.isCustomerChoiceGiftSelection === true ||
    line.isAutoAddedOfferGift === true
  );
}

// سطر غير مدفوع فعليًا (هدية): هدية تلقائية، هدية اختيار عميل، أو وحدة مجانية.
// تنبيه مهم: الوحدة المدفوعة التي أخذت خصم عرض (مثل "القطعة الثانية بخصم 40%")
// يعلّمها محرك الأسعار بـ isOfferBenefit=true لكنها مدفوعة — استبعادها يحذف
// منتجًا مدفوعًا من شاشة التعديل ومن إعادة الحساب. لا تستخدم isOfferBenefitLine
// لبناء السطور القابلة للتعديل؛ استخدم isGiftLine.
export function isGiftLine(line) {
  if (!line || typeof line !== "object") return false;
  return (
    line.isAutoAddedOfferGift === true ||
    line.isCustomerChoiceGiftSelection === true ||
    line.isFree === true
  );
}

// السطور القابلة للتعديل من طلب مخزَّن: المدفوعة فقط، مجمّعة بالمنتج/اللون/المقاس.
// محرك الأسعار يقسّم الوحدة المخفَّضة بعرض في سطر مستقل بكمية 1، فلازم التجميع
// وإلا ظهرت نفس القطعة كسطرين أو اختفى سطر مدفوع خلف علم isOfferBenefit.
export function buildEditablePaidLines(lineItems) {
  const result = [];
  const indexByKey = new Map();
  for (const line of Array.isArray(lineItems) ? lineItems : []) {
    if (isGiftLine(line)) continue;
    const key = lineKey(line);
    const existingIndex = indexByKey.get(key);
    if (existingIndex !== undefined) {
      result[existingIndex] = {
        ...result[existingIndex],
        quantity: lineQuantity(result[existingIndex]) + lineQuantity(line),
      };
    } else {
      indexByKey.set(key, result.length);
      result.push({ ...line, quantity: lineQuantity(line) });
    }
  }
  return result;
}

// صورة اللون المختار — نفس قاعدة واجهة المتجر (ProductView): قيمة
// colorSwatches[اللون] لو كانت صورة (رابط أو مسار)، وإلا الصورة الافتراضية.
// صورة السلة في الموقع تتبع اللون المختار؛ الطلبات المعدَّلة يجب أن تطابقها.
export function colorImageFor(product, color) {
  if (!product || typeof product !== "object") return "";
  const swatch = color ? product.colorSwatches?.[color] : null;
  if (typeof swatch === "string" && (swatch.startsWith("http") || swatch.includes("/"))) {
    return swatch;
  }
  return String(product.images?.[0] || product.mainImage || "");
}

// اختيارات هدايا الطلب الأصلي (الهدية التلقائية): خريطة مفتاح الهدية إلى
// اللون/المقاس/الصورة كما اختارها العميل وقت الطلب. تُستخدم لتهيئة شاشة
// التعديل حتى يبقى اختيار العميل كما هو — قرار المالك: اللون الأصلي يُحفظ
// حتى لو خلص من المخزون (قد يكون القطعة جاهزة فعلًا)، والافتراضي يُملأ فقط
// للهدايا الجديدة بلا اختيار أصلي. لا يُفلتر بالتوافر هنا عمدًا.
export function buildOriginalAutoGiftSelections(lineItems) {
  const out = {};
  for (const line of Array.isArray(lineItems) ? lineItems : []) {
    if (!line || line.isAutoAddedOfferGift !== true || !line.offerId) continue;
    const key = getOfferGiftSelectionKey(line.offerId, {
      handle: line.productHandle,
      productHandle: line.productHandle,
      id: line.productId,
      productId: line.productId,
    });
    if (out[key]) continue;
    out[key] = {
      productId: String(line.productId || ""),
      productHandle: String(line.productHandle || ""),
      selectedColor: String(line.selectedColor || ""),
      selectedSize: String(line.selectedSize || ""),
      image: String(line.image || ""),
    };
  }
  return out;
}

// اختيارات هدايا "اختر هديتك" الأصلية بنفس قاعدة الحفظ أعلاه: تُهيّئ قائمة
// الهدايا المختارة في شاشة التعديل حتى لا يضيع اختيار العميل ويُضطر الموظف
// لاختياره من جديد بلون افتراضي.
export function buildOriginalSelectGiftSelections(lineItems) {
  const out = [];
  const seen = new Set();
  for (const line of Array.isArray(lineItems) ? lineItems : []) {
    if (!line || line.isCustomerChoiceGiftSelection !== true) continue;
    const selectionId = String(line.giftSelectionId || line.selectionId || "").trim();
    const id = String(line.productId || line.productHandle || "").trim();
    if (!selectionId || !id || seen.has(selectionId)) continue;
    seen.add(selectionId);
    out.push({
      selectionId,
      offerId: String(line.offerId || ""),
      productHandle: String(line.productHandle || ""),
      id,
      title: String(line.productTitle || line.title || "منتج"),
      selectedColor: String(line.selectedColor || ""),
      selectedSize: String(line.selectedSize || ""),
      image: String(line.image || ""),
    });
  }
  return out;
}

export function hasBundleLine(line) {
  if (!line || typeof line !== "object") return false;
  return Boolean(line.bundleGroupId || line.bundleRole || line.bundleParentId);
}

// مفتاح مطابقة السطر: المنتج + اللون + المقاس (نصوص مُطبَّعة).
export function lineKey(line) {
  return [
    normalizeText(line?.productId || line?.productHandle || line?.handle),
    normalizeText(line?.selectedColor),
    normalizeText(line?.selectedSize),
  ].join("|");
}

export function lineTitle(line) {
  return String(
    line?.productTitle || line?.title || line?.name || "منتج",
  ).trim();
}

export function lineQuantity(line) {
  const qty = Number(line?.quantity ?? line?.qty);
  return Number.isInteger(qty) && qty > 0 ? qty : 1;
}

// خصم سطر واحد: نسبة % من سعر الوحدة، أو مبلغ ثابت لكل وحدة.
// يرجع مبلغ الخصم لكل وحدة (0 لو لا يوجد خصم). null = خصم غير صالح.
export function discountPerUnit(unitPrice, discount) {
  if (!discount || discount.type == null) return 0;
  const price = toAmount(unitPrice);
  if (!Number.isFinite(price) || price <= 0) return null;
  if (discount.type === "percent") {
    const pct = Number(discount.value);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return null;
    return round2((price * pct) / 100);
  }
  if (discount.type === "fixed") {
    const fixed = toAmount(discount.value);
    if (!Number.isFinite(fixed) || fixed < 0 || fixed > price) return null;
    return round2(fixed);
  }
  return null;
}

// صافي سطر مدفوع واحد بعد خصمه: { unitPrice, discountPerUnit, net }.
export function lineNet(unitPrice, quantity, discount) {
  const price = round2(toAmount(unitPrice));
  const perUnit = discountPerUnit(price, discount);
  if (perUnit === null) return null;
  return {
    unitPrice: price,
    discountPerUnit: perUnit,
    effectiveUnitPrice: round2(price - perUnit),
    net: round2((price - perUnit) * quantity),
  };
}

// حساب إجمالي التعديل من سطور محلولة (كل سطر: unitPrice + quantity + discount).
// lines: [{ unitPrice, quantity, discount }] للسطور المدفوعة،
// وofferLines: [{ price, quantity }] لسطور العرض المنقولة حرفيًا.
// shipping: الشحن المجمّد من الطلب الأصلي.
// originalDiscountAmount: الخصم الأصلي المجمّد بالجنيه (كود/عرض وقت الطلب).
// orderDiscount: { type: "percent"|"fixed"|null, value } — خصم يدوي واحد على الطلب.
// يرجع null لو خصم الطلب غير صالح.
export function computeEditTotals({
  lines,
  offerLines = [],
  shipping = 0,
  originalDiscountAmount = 0,
  orderDiscount = null,
}) {
  let subtotal = 0;
  for (const line of lines || []) {
    const net = lineNet(line.unitPrice, line.quantity, line.discount || null);
    if (!net) return null;
    subtotal = round2(subtotal + net.net);
  }
  for (const line of offerLines || []) {
    subtotal = round2(
      subtotal + round2(toAmount(line.price) * lineQuantity(line)),
    );
  }

  let orderDiscountAmount = 0;
  if (orderDiscount && orderDiscount.type != null) {
    if (orderDiscount.type === "percent") {
      const pct = Number(orderDiscount.value);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return null;
      orderDiscountAmount = round2((subtotal * pct) / 100);
    } else if (orderDiscount.type === "fixed") {
      const fixed = toAmount(orderDiscount.value);
      if (!Number.isFinite(fixed) || fixed < 0 || fixed > subtotal) return null;
      orderDiscountAmount = round2(fixed);
    } else {
      return null;
    }
  }

  const discountAmount = round2(
    toAmount(originalDiscountAmount) + orderDiscountAmount,
  );
  const shippingAmount = round2(Math.max(0, toAmount(shipping)));
  const total = round2(Math.max(0, subtotal - discountAmount + shippingAmount));
  return {
    subtotal,
    orderDiscountAmount,
    discountAmount,
    shipping: shippingAmount,
    total,
  };
}

// التحقق من التجاوز اليدوي للإجمالي. يرجع كود خطأ أو null.
// role: دور الموظّف ("owner" | "admin" | ...).
export function validateManualOverride({
  manualTotal,
  computedTotal,
  reason,
  role,
}) {
  if (manualTotal === undefined || manualTotal === null || manualTotal === "") {
    return null;
  }
  if (role !== "owner" && role !== "admin") return "manual_override_forbidden";
  const target = toAmount(manualTotal);
  const computed = round2(toAmount(computedTotal));
  if (!Number.isFinite(target) || target < 0) return "manual_override_invalid";
  if (target > computed) return "manual_override_increase_forbidden";
  if (!String(reason || "").trim()) return "manual_override_reason_required";
  if (round2(computed - target) > MANUAL_OVERRIDE_CAP_EGP) {
    return "manual_override_cap_exceeded";
  }
  return null;
}

// نوع التسوية بعد الحفظ (للعرض في شاشة المراجعة والرد).
// المدفوع أونلاين قابل للتعديل، وأي فرق يُسوّى يدويًا خارج النظام
// (رد/تحصيل) — لا يُمس أي كود دفع، الفرق يُعرض ويُسجَّل فقط.
export function settlementType(paymentMethod, oldTotal, newTotal) {
  const method = normalizeText(paymentMethod);
  const oldT = round2(toAmount(oldTotal));
  const newT = round2(toAmount(newTotal));
  if (method !== "cod") {
    if (newT > oldT) return "online_collect";
    if (newT < oldT) return "online_refund";
    return "online_unchanged";
  }
  if (newT > oldT) return "cod_collect";
  if (newT < oldT) return "cod_less";
  return "cod_unchanged";
}

export const SETTLEMENT_LABEL_AR = {
  cod_collect: "سيُحصَّل المبلغ الجديد عند الاستلام",
  cod_less: "المبلغ المستحق أقل من قبل",
  cod_unchanged: "الإجمالي لم يتغيّر",
  online_unchanged: "طلب مدفوع أونلاين — الإجمالي لم يتغيّر، لا تسوية",
  online_collect: "طلب مدفوع أونلاين — مطلوب تحصيل الفرق من العميل (تسوية يدوية خارج النظام)",
  online_refund: "طلب مدفوع أونلاين — مطلوب رد الفرق للعميل (تسوية يدوية خارج النظام)",
};

// خطأ إعادة الحساب من الـ quote يُعرض برسالته العربية كما هي.

// ملخص الفرق بين سطور قبل/بعد — لسجل التدقيق وشاشة المراجعة.
export function diffLines(oldLines, newLines) {
  const summarize = (line) => ({
    title: lineTitle(line),
    color: String(line?.selectedColor || ""),
    size: String(line?.selectedSize || ""),
    quantity: lineQuantity(line),
    price: round2(toAmount(line?.price)),
  });
  const oldByKey = new Map((oldLines || []).map((l) => [lineKey(l), l]));
  const newByKey = new Map((newLines || []).map((l) => [lineKey(l), l]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [key, line] of newByKey) {
    if (!oldByKey.has(key)) added.push(summarize(line));
  }
  for (const [key, line] of oldByKey) {
    if (!newByKey.has(key)) removed.push(summarize(line));
  }
  for (const [key, line] of newByKey) {
    const old = oldByKey.get(key);
    if (!old) continue;
    if (lineQuantity(old) !== lineQuantity(line)) {
      changed.push({
        ...summarize(line),
        oldQuantity: lineQuantity(old),
        newQuantity: lineQuantity(line),
      });
    }
  }
  return { added, removed, changed };
}

// ============================================
// 👤 بيانات العميل في تعديل الطلب
// ============================================
// كل بيانات العميل قابلة للتعديل من شاشة تعديل الطلب؛ القطع مش جزء
// من ده. المفتاح هنا هو اسم الحقل في واجهة التعديل، والقيمة اسم
// الحقل المخزَّن في مستند الطلب.
export const CUSTOMER_FIELD_LABELS = {
  name: "اسم العميل",
  phone: "رقم الهاتف",
  alternatePhone: "الهاتف البديل",
  email: "البريد الإلكتروني",
  address1: "عنوان الشارع",
  address2: "تفاصيل العنوان",
  city: "المدينة / المنطقة",
  province: "المحافظة",
};

export const CUSTOMER_ORDER_FIELDS = {
  name: "Billing Name",
  phone: "Phone",
  alternatePhone: "Alternate Phone",
  email: "Email",
  address1: "Shipping Address1",
  address2: "Shipping Address2",
  city: "Shipping City",
  province: "Shipping Province",
};

// المحافظات اللي الشحن والتوصيل بيتحسبوا بيها (نفس قايمة الشيك آوت).
export const CUSTOMER_GOVERNORATES = Object.keys(GOVERNORATE_BOSTA_CITY_IDS);

export const CUSTOMER_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_CUSTOMER_TEXT = 300;

export function currentCustomer(order) {
  return {
    name: String(order?.["Billing Name"] || "").trim(),
    phone: String(order?.Phone || order?.["Shipping Phone"] || "").trim(),
    alternatePhone: String(order?.["Alternate Phone"] || "").trim(),
    email: String(order?.Email || "").trim(),
    address1: String(order?.["Shipping Address1"] || "").trim(),
    address2: String(order?.["Shipping Address2"] || "").trim(),
    city: String(order?.["Shipping City"] || "").trim(),
    province: String(order?.["Shipping Province"] || "").trim(),
  };
}

// يتحقق من بيانات العميل القادمة من الواجهة. يرجع:
//   { error } لو فيه قيمة جديدة غير صالحة، أو
//   { patch, changes, effective } حيث patch = حقول الطلب اللي اتغيّرت
//   بس، changes = [{ field, label, from, to }] لسجل التدقيق،
//   و effective = بيانات العميل بعد التعديل (للـ quote والمعاينة).
// الحقل اللي ما اتغيّرش ما بيتفحصش: بيانات قديمة (مستوردة مثلًا) تفضل
// زي ما هي، والرفض للقيم الجديدة بس.
export function validateCustomerEdit(order, input) {
  const current = currentCustomer(order);
  const patch = {};
  const changes = [];
  const effective = { ...current };
  if (input === undefined || input === null) return { patch, changes, effective };
  if (typeof input !== "object" || Array.isArray(input)) {
    return { error: "invalid_customer_payload" };
  }

  for (const key of Object.keys(CUSTOMER_ORDER_FIELDS)) {
    if (typeof input[key] !== "string") continue;
    const raw = input[key].trim();
    if (raw === current[key]) continue;

    if (key === "name" && !raw) return { error: "invalid_customer_name" };
    if (key === "address1" && !raw) return { error: "invalid_customer_address" };
    if (key === "city" && !raw) return { error: "invalid_customer_city" };
    if (key === "phone" && !isValidEgyptPhone(raw)) return { error: "invalid_customer_phone" };
    if (key === "alternatePhone" && raw && !isValidEgyptPhone(raw)) {
      return { error: "invalid_customer_phone" };
    }
    if (key === "email" && raw && !CUSTOMER_EMAIL_PATTERN.test(raw)) {
      return { error: "invalid_customer_email" };
    }
    if (key === "province" && !GOVERNORATE_BOSTA_CITY_IDS[raw]) {
      return { error: "invalid_customer_governorate" };
    }
    if (raw.length > MAX_CUSTOMER_TEXT) return { error: "invalid_customer_payload" };

    let value = raw;
    if (key === "phone") value = normalizeEgyptPhone(raw);
    if (key === "email") value = raw.toLowerCase();
    effective[key] = value;

    patch[CUSTOMER_ORDER_FIELDS[key]] = value;
    // الهاتف بيتكتب في الحقلين مع بعض: الشيك آوت بيكتبهم بنفس القيمة،
    // وبوسطة بتقرا Phone أو Shipping Phone.
    if (key === "phone") patch["Shipping Phone"] = value;
    changes.push({
      field: CUSTOMER_ORDER_FIELDS[key],
      label: CUSTOMER_FIELD_LABELS[key],
      from: current[key],
      to: value,
    });
  }

  return { patch, changes, effective };
}
