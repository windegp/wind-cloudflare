// ============================================
// 🧾 MANUAL ORDER — طلب يدوي من لوحة التحكم
// ============================================
//
// طلبات العملاء اللي بتيجي من الرسائل بتتعمل من صفحة أدمن، وبتتعامل
// زي أي طلب عادي: نفس التسعير بالسيرفر، نفس رقم الطلب، نفس الإيميل
// والإشعار، ونفس الظهور في صفحة الطلبات.
//
// الملف ده فيه التحقق من مدخلات الصفحة بس (بيانات العميل والسطور).
// مفيش أي سعر بيتقبل من المتصفح: الأسعار بتيجي من createServerCheckoutQuote
// زي التشيك آوت بالظبط.

export const MANUAL_ORDER_PAYMENT_METHODS = ["cod", "instapay"];
export const MAX_MANUAL_ORDER_LINES = 20;
export const MAX_MANUAL_LINE_QTY = 20;

export class ManualOrderError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "ManualOrderError";
    this.code = code;
    this.status = status;
  }
}

const EMAIL_PATTERN = /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,100}$/;

const text = (value, length = 300) => String(value ?? "").trim().slice(0, length);
const digits = (value) => String(value ?? "").replace(/\D/g, "");

// الطلب اليدوي بياخد نفس شكل orderId بتاع التشيك آوت، ومفتاح التكرار
// اللي الصفحة بتولّده هو اللي بيمنع تكرار الطلب لو الموظف داس مرتين:
// نفس المفتاح = نفس الـorderId = نفس الطلب (replay) مش طلب جديد.
export function manualOrderId(requestId) {
  const id = text(requestId, 100);
  if (!REQUEST_ID_PATTERN.test(id)) {
    throw new ManualOrderError("INVALID_REQUEST_ID", "مفتاح المحاولة غير صالح. أعد تحميل الصفحة وحاول تاني.");
  }
  return `WIND-${id}`;
}

function normalizeCustomer(raw = {}) {
  const customer = {
    email: text(raw.email, 120).toLowerCase(),
    phone: text(raw.phone, 30),
    firstName: text(raw.firstName, 80),
    lastName: text(raw.lastName, 80),
    address: text(raw.address),
    landmark: text(raw.landmark),
    city: text(raw.city, 100),
    governorate: text(raw.governorate, 100),
    postalCode: text(raw.postalCode, 20),
    altPhone: text(raw.altPhone, 30),
  };
  if (!EMAIL_PATTERN.test(customer.email)) {
    throw new ManualOrderError("INVALID_EMAIL", "إيميل العميل مطلوب وصحيح — عليه بيتبعت تأكيد الطلب.");
  }
  if (digits(customer.phone).length < 11) {
    throw new ManualOrderError("INVALID_PHONE", "رقم تليفون العميل لازم يكون 11 رقم على الأقل.");
  }
  if (!customer.firstName) throw new ManualOrderError("INVALID_FIRST_NAME", "اسم العميل مطلوب.");
  if (!customer.address) throw new ManualOrderError("INVALID_ADDRESS", "عنوان العميل مطلوب.");
  if (!customer.city) throw new ManualOrderError("INVALID_CITY", "المدينة أو المنطقة مطلوبة.");
  if (!customer.governorate) throw new ManualOrderError("INVALID_GOVERNORATE", "المحافظة مطلوبة.");
  return customer;
}

function normalizeLines(raw) {
  const lines = Array.isArray(raw) ? raw : [];
  if (!lines.length) throw new ManualOrderError("EMPTY_ORDER", "ضيف منتج واحد على الأقل.");
  if (lines.length > MAX_MANUAL_ORDER_LINES) {
    throw new ManualOrderError("TOO_MANY_LINES", `أقصى عدد سطور في الطلب ${MAX_MANUAL_ORDER_LINES}.`);
  }
  return lines.map((line) => {
    const productId = text(line?.productId, 120);
    const productHandle = text(line?.productHandle || line?.handle, 200);
    if (!productId && !productHandle) {
      throw new ManualOrderError("INVALID_LINE", "سطر فيه منتج من غير معرّف. اختار المنتج تاني.");
    }
    const quantity = Number(line?.quantity ?? line?.qty);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_MANUAL_LINE_QTY) {
      throw new ManualOrderError("INVALID_QUANTITY", `الكمية لازم تكون من 1 إلى ${MAX_MANUAL_LINE_QTY}.`);
    }
    return {
      id: productId || productHandle,
      productId,
      productHandle,
      selectedColor: text(line?.selectedColor, 80),
      selectedSize: text(line?.selectedSize, 80),
      qty: quantity,
      image: text(line?.image, 500),
    };
  });
}

// بيرجّع الشكل اللي محرك التسعير والحفظ بيفهموه. أي حقل سعر جاي من
// المتصفح بيتشال هنا تمامًا.
export function normalizeManualOrderInput(body = {}) {
  const requestId = text(body.requestId, 100);
  const orderId = manualOrderId(requestId);
  const paymentMethod = text(body.paymentMethod, 20).toLowerCase();
  if (!MANUAL_ORDER_PAYMENT_METHODS.includes(paymentMethod)) {
    throw new ManualOrderError("INVALID_PAYMENT_METHOD", "الطلبات اليدوية بتتعمل COD أو InstaPay بس.");
  }
  const customer = normalizeCustomer(body.customer);
  const cartItems = normalizeLines(body.lines);
  return {
    requestId,
    orderId,
    paymentMethod,
    customer,
    cartItems,
    promoCode: text(body.promoCode, 60).toUpperCase(),
    // 🧪 طلب تجريبي: بوليان صريح بس — أي قيمة تانية = false.
    isTest: body?.isTest === true,
  };
}
