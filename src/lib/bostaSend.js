// ============================================
// 📦 BOSTA SEND — بناء شحنة بوسطة من طلب WIND وإرسالها
// ============================================
//
// هذه الوحدة هي نقطة الإرسال الوحيدة إلى بوسطة: يستخدمها مسار الأدمن
// اليدوي الآن، وسيستخدمها لاحقًا الوضع التلقائي (عندما يصبح الطلب
// "جاهز للشحن") دون أي تغيير في المنطق هنا.
//
// لا تقرأ هذه الوحدة أي مفتاح من أي مكان: المفتاح يُمرَّر من المتصل
// (المسار يقرؤه من متغير البيئة BOSTA_API_KEY). لا يُسجَّل المفتاح
// ولا بيانات العميل في أي log — فقط رموز الأخطاء وأرقام الطلبات.
//
// مرجع الحقول: docs.bosta.co — "Create Your First Delivery" و
// "Format Bosta Address". الشحنة المنشأة حقيقية — لا تستدعِ create
// في اختبار.

export const BOSTA_API_BASE = "https://app.bosta.co/api/v2";
export const BOSTA_DELIVERY_TYPE_DELIVER = 10;
export const BOSTA_MAX_COD = 30000;
// قفل الإرسال: يمنع شحنتين لنفس الطلب لو اتنين ضغطوا في نفس اللحظة.
// بعد انتهاء المدة يُعتبر القفل مهجورًا (الطلب فشل في المنتصف) فيقدر
// الموظف يعيد المحاولة أو يسجّل رقم التتبع يدويًا.
export const BOSTA_SEND_LOCK_MS = 10 * 60 * 1000;

export class BostaError extends Error {
  constructor(code, status = 502, details = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function round2(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

// تقريب المبلغ: رقم من Total (قد يأتي نصًا في طلبات Shopify القديمة).
export function orderTotal(order) {
  const raw = order?.Total;
  if (typeof raw === "number") return raw;
  const parsed = Number(String(raw ?? "").replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function paymentMethodOf(order) {
  return String(order?.["Payment Method"] || "").trim().toLowerCase();
}

export function financialStatusOf(order) {
  return String(order?.["Financial Status"] || "").trim().toLowerCase();
}

// إنستاباي غير مؤكد: العميل اختار إنستاباي ولسه مش مسجّل إنه حوّل.
// الطلب ده مش بيتبعت لبوسطة من غير قرار صريح من الموظف، والقرار
// بيوصف الواقع بس — ما بيغيّرش حالة الطلب بنفسه.
export const INSTAPAY_COD_COLLECT = "collect";
export const INSTAPAY_COD_PREPAID = "prepaid";
export const INSTAPAY_COD_CHOICES = [INSTAPAY_COD_COLLECT, INSTAPAY_COD_PREPAID];

export function instapayAwaitingConfirmation(order) {
  return paymentMethodOf(order) === "instapay" && financialStatusOf(order) !== "paid";
}

export function isValidInstapayChoice(value) {
  return INSTAPAY_COD_CHOICES.includes(String(value || ""));
}

// مبلغ التحصيل اللي بيتبعت لبوسطة في حقل cod:
// - مدفوع أصلًا = صفر (زي ما كان).
// - إنستاباي غير مؤكد = حسب قرار الموظف: "prepaid" صفر، و"collect" الإجمالي.
// - أي طريقة تانية غير مدفوعة = إجمالي الطلب (سلوك الكاش القديم بلا تغيير).
export function codForOrder(order, instapayChoice) {
  if (financialStatusOf(order) === "paid") return 0;
  if (instapayAwaitingConfirmation(order) && instapayChoice === INSTAPAY_COD_PREPAID) {
    return 0;
  }
  return round2(orderTotal(order));
}

// هل القفل الحالي لسه ساري؟ (قفل قديم = محاولة فشلت في المنتصف)
export function bostaSendLockActive(order, nowMs = Date.now()) {
  const lockedAt = Number(order?.bostaSendLockedAtMs);
  if (!Number.isFinite(lockedAt) || lockedAt <= 0) return false;
  return nowMs - lockedAt < BOSTA_SEND_LOCK_MS;
}

// تنظيف موبايل مصري: أرقام فقط، وتحويل 20xxxxxxxxxx إلى 01xxxxxxxxx.
export function normalizeEgyptPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("20")) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export function isValidEgyptPhone(phone) {
  return /^01[0-9]{9}$/.test(normalizeEgyptPhone(phone));
}

// تقسيم اسم العميل: أول كلمة اسم أول، والباقي اسم أخير؛ بوسطة نفسها
// تخزّن "-" عندما لا يوجد اسم أخير (شوهد في بيانات حيّة).
export function splitCustomerName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "-" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function orderItems(order) {
  return Array.isArray(order?.lineItems) ? order.lineItems : [];
}

function itemsCount(order) {
  return orderItems(order).reduce((sum, line) => {
    const qty = Number(line?.quantity ?? line?.qty) || 0;
    return sum + (qty > 0 ? qty : 0);
  }, 0);
}

function itemsDescription(order) {
  const names = orderItems(order).map((line) => {
    const title =
      line?.productTitle || line?.title || line?.name || "منتج";
    const qty = Number(line?.quantity ?? line?.qty) || 1;
    const color = line?.selectedColor ? ` (${line.selectedColor})` : "";
    return `${title}${color} x ${qty}`;
  });
  const text = names.join(", ");
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}

// حقول المستلم بنفس الشكل اللي الإنشاء بيبعته بالظبط.
export function receiverForOrder(order) {
  const name = String(order?.["Billing Name"] || "").trim();
  const { firstName, lastName } = splitCustomerName(name);
  const phone = normalizeEgyptPhone(
    order?.Phone || order?.["Shipping Phone"] || "",
  );
  const email = String(order?.Email || "").trim().toLowerCase();
  return {
    firstName,
    lastName,
    phone,
    ...(email ? { email } : {}),
  };
}

// عنوان التسليم: city/districtId/zoneId بتيجي من منطقة بوسطة المحلولة
// (نفس اللي الإنشاء استخدمها ومحفوظة على الطلب)، والنص من حقول الشحن.
export function dropOffForOrder(order, area) {
  // تفاصيل العنوان (شقة/دور/علامة مميزة) بتتحط في نفس سطر الشارع: بوسطة
  // عندها firstLine للشارع وsecondLine للمنطقة، ومفيش حقل تالت. من غير
  // كده التعديل بيتحفظ عندنا ومايوصلش للمندوب.
  const firstLine = [
    String(order?.["Shipping Address1"] || "").trim(),
    String(order?.["Shipping Address2"] || "").trim(),
  ]
    .filter(Boolean)
    .join(" - ");
  const secondLine = [
    String(order?.["Shipping City"] || "").trim(),
    String(order?.["Shipping Province"] || "").trim(),
  ]
    .filter(Boolean)
    .join("، ");
  return {
    city: area.cityName,
    districtId: area.districtId,
    firstLine,
    ...(area.zoneId ? { zoneId: area.zoneId } : {}),
    ...(secondLine ? { secondLine } : {}),
    isWorkAddress: false,
  };
}

// الحالات اللي بوسطة بتسمح بتعديل الشحنة فيها (مواصفة بوسطة v2:
// PUT /deliveries/business/{trackingNumber} — 10, 11, 20, 21, 22, 24, 30, 41, 47).
export const BOSTA_EDITABLE_STATES = [10, 11, 20, 21, 22, 24, 30, 41, 47];

export function bostaStateAllowsEdit(state) {
  return BOSTA_EDITABLE_STATES.includes(Number(state));
}

// حمولة تعديل الشحنة: المستلم والعنوان بس. مفيش cod ولا specs ولا مرجع —
// التعديل ما بيغيّرش مبلغ التحصيل ولا الشحنة نفسها.
export function buildBostaDeliveryUpdate(order, area) {
  if (!area || !area.cityName || !area.districtId) {
    throw new BostaError("bosta_zone_unmapped", 409);
  }
  return {
    receiver: receiverForOrder(order),
    dropOffAddress: dropOffForOrder(order, area),
  };
}

// تعديل شحنة موجودة على نفس رقم التتبع (PUT). بيرمي BostaError:
// - bosta_update_rejected (409): بوسطة رفضت — غالبًا الحالة مابتسمحش.
// - bosta_delivery_not_found (409): الشحنة مش موجودة عندهم.
// - bosta_auth_failed / bosta_update_unavailable / bosta_update_failed.
export async function updateBostaDelivery(trackingNumber, payload, { apiKey, fetchImpl } = {}) {
  if (!apiKey) throw new BostaError("bosta_not_configured", 500);
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) throw new BostaError("bosta_missing_tracking", 400);
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(
      `${BOSTA_API_BASE}/deliveries/business/${encodeURIComponent(tracking)}`,
      {
        method: "PUT",
        headers: { Authorization: apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
  } catch {
    throw new BostaError("bosta_update_unavailable", 502);
  }
  let body = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  if (response.status === 401 || response.status === 403) {
    throw new BostaError("bosta_auth_failed", 500);
  }
  if (response.status === 404) {
    throw new BostaError("bosta_delivery_not_found", 409);
  }
  if (!response.ok || body?.success === false) {
    const errorCode = Number(body?.errorCode) || null;
    const rejected = response.status >= 400 && response.status < 500;
    throw new BostaError(
      rejected ? "bosta_update_rejected" : "bosta_update_failed",
      rejected ? 409 : 502,
      { errorCode, httpStatus: response.status },
    );
  }
  return {
    ok: true,
    message: String(body?.data?.message || body?.message || ""),
  };
}

// يبني حمولة إنشاء الشحنة. يرمي BostaError برمز واضح عند أي نقص.
// area: نتيجة resolveBostaArea أو اختيار يدوي { cityId, cityName,
// zoneId, districtId } — لا بد أن تحمل districtId.
export function buildBostaDeliveryPayload(order, area, options = {}) {
  const name = String(order?.["Billing Name"] || "").trim();
  if (!name) throw new BostaError("bosta_missing_customer_name", 400);
  const receiver = receiverForOrder(order);
  const phone = receiver.phone;
  if (!isValidEgyptPhone(phone)) {
    throw new BostaError("bosta_invalid_phone", 400);
  }

  if (!area || !area.cityId || !area.cityName) {
    throw new BostaError("bosta_zone_unmapped", 400);
  }
  if (!area.districtId) {
    throw new BostaError("bosta_zone_unmapped", 400, {
      cityId: area.cityId,
      cityName: area.cityName,
      zoneId: area.zoneId || null,
      zoneName: area.zoneName || null,
    });
  }

  const firstLine = String(order?.["Shipping Address1"] || "").trim();
  if (firstLine.length <= 5) {
    throw new BostaError("bosta_address_too_short", 400);
  }
  const dropOffAddress = dropOffForOrder(order, area);

  const reference = bostaReferenceForOrder(order);
  if (!reference) throw new BostaError("bosta_missing_reference", 400);

  // إنستاباي غير مؤكد: مفيش شحنة من غير قرار صريح (تحصيل كاش أو تحويل
  // مؤكد). القرار نفسه ما بيغيّرش حالة الطلب — بيسجل الواقع بس.
  const instapayChoice = options?.instapayChoice;
  if (instapayAwaitingConfirmation(order) && !isValidInstapayChoice(instapayChoice)) {
    throw new BostaError("bosta_instapay_choice_required", 400);
  }

  const cod = codForOrder(order, instapayChoice);
  if (cod > BOSTA_MAX_COD) {
    throw new BostaError("bosta_cod_over_limit", 400, { cod });
  }

  const count = itemsCount(order);
  if (count < 1) throw new BostaError("bosta_no_items", 400);

  const payload = {
    type: BOSTA_DELIVERY_TYPE_DELIVER,
    cod,
    dropOffAddress,
    receiver,
    specs: {
      packageType: "Small",
      packageDetails: {
        description: itemsDescription(order),
        itemsCount: count,
      },
    },
    // نفس المرجع يُرسل كـ uniqueBusinessReference حتى يرفض بوسطة أي
    // شحنة ثانية لنفس الطلب (حماية إضافية بجانب القفل المحلي).
    businessReference: reference,
    uniqueBusinessReference: reference,
    ...(String(order?.Notes || order?.Note || "").trim()
      ? { notes: String(order.Notes || order.Note).trim() }
      : {}),
  };
  return payload;
}

// مرجع الشحنة عند بوسطة. المحاولة الأولى بالاسم المجرد، وبعد كل فك
// ارتباط بنزيد R2 و R3 … عشان بوسطة ما ترفضش الشحنة الجديدة كمرجع
// مكرر (uniqueBusinessReference لازم يكون فريد).
export function bostaReferenceForOrder(order) {
  const base = String(order?.Name || order?.id || "").trim();
  if (!base) return "";
  const unlinks = Number(order?.bostaRetryCount);
  const attempt = Number.isFinite(unlinks) && unlinks > 0 ? Math.floor(unlinks) + 1 : 1;
  return attempt === 1 ? base : `${base}-R${attempt}`;
}

// إلغاء شحنة في بوسطة (DELETE /deliveries/business/{trackingNumber}/terminate).
// ما بترميش استثناء للفشل العادي: المسار بيسجل النتيجة ويكمل فك
// الارتباط حتى لو بوسطة رفضت أو الشحنة مش موجودة أصلًا.
export async function terminateBostaDelivery(trackingNumber, { apiKey, fetchImpl } = {}) {
  if (!apiKey) throw new BostaError("bosta_not_configured", 500);
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) return { ok: false, outcome: "skipped" };
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(
      `${BOSTA_API_BASE}/deliveries/business/${encodeURIComponent(tracking)}/terminate`,
      { method: "DELETE", headers: { Authorization: apiKey } },
    );
  } catch {
    return { ok: false, outcome: "failed" };
  }
  if (response.status === 404) {
    // الشحنة مش موجودة عند بوسطة (اتلغت أو اتمسحت) — ده مش خطأ.
    return { ok: true, outcome: "not_found" };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, outcome: "auth_failed" };
  }
  if (!response.ok) return { ok: false, outcome: "failed", status: response.status };
  return { ok: true, outcome: "terminated" };
}

// يستدعي إنشاء الشحنة في بوسطة. fetchImpl قابل للحقن في الاختبارات.
// يرجع { deliveryId, trackingNumber, message }.
export async function createBostaDelivery(payload, { apiKey, fetchImpl } = {}) {
  if (!apiKey) throw new BostaError("bosta_not_configured", 500);
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(
      `${BOSTA_API_BASE}/deliveries?apiVersion=1`,
      {
        method: "POST",
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );
  } catch {
    throw new BostaError("bosta_unavailable", 502);
  }

  let body = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }

  if (response.status === 401 || response.status === 403) {
    throw new BostaError("bosta_auth_failed", 500);
  }
  if (!response.ok || body?.success === false) {
    const errorCode = Number(body?.errorCode) || null;
    // رموز بوسطة الموثقة تُمرَّر كما هي ليظهر سبب الرفض بوضوح.
    if (errorCode && [3001, 3002, 3003, 3004, 3007, 3009, 1073].includes(errorCode)) {
      throw new BostaError(`bosta_error_${errorCode}`, 400, { errorCode });
    }
    throw new BostaError("bosta_api_error", 502, {
      errorCode,
      httpStatus: response.status,
    });
  }

  const data = body?.data || {};
  const deliveryId = String(data._id || "");
  const trackingNumber = String(data.trackingNumber || "");
  if (!deliveryId || !trackingNumber) {
    throw new BostaError("bosta_bad_response", 502);
  }
  return { deliveryId, trackingNumber, message: String(data.message || "") };
}

// نقطة الإرسال الوحيدة: تبني الحمولة من الطلب والمنطقة المحلولة، ثم
// تنشئ الشحنة. لا تكتب في Firestore — الكتابة مسؤولية المتصل (المسار
// يكتب رقم التتبع مع شرط النسخة المتفائل). هذه الدالة نفسها هي ما
// سيناديه الوضع التلقائي لاحقًا.
// area: نتيجة resolveBostaArea أو اختيار يدوي من المنتقي
// { cityId, cityName, zoneId, districtId } — لا بد أن تحمل districtId.
export async function sendOrderToBosta({ order, area, apiKey, fetchImpl, instapayChoice }) {
  // حارس أخير: طلب تجريبي مايتحوّلش لشحنة حقيقية عند بوسطة مهما نادى عليه مين.
  if (order?.isTest === true) {
    return { ok: false, error: "order_is_test", reason: "test_order_not_shippable" };
  }
  const payload = buildBostaDeliveryPayload(order, area, { instapayChoice });
  const result = await createBostaDelivery(payload, { apiKey, fetchImpl });
  return { ...result, cod: payload.cod };
}
