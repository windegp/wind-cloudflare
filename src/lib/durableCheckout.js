import { validDisplayNumber } from "@/lib/orderDisplayNumber";
import { verifyCheckoutQuote } from "@/lib/checkoutQuoteToken";
import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { serverOrderStore, OrderStoreError } from "@/lib/serverOrderStore";
import { lookupKashierOrder } from "@/lib/kashierOrderLookup";
import { markAbandonedDraftConvertedQuietly } from "@/lib/cartRecoveryStore";
import { sanitizeBostaAreaFields } from "@/lib/bostaCheckoutArea";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { testOrderForIdentity } from "@/lib/testMode";
import { buildNewOrderLinkWrites } from "@/lib/orderLinks";

export const CHECKOUT_ATTEMPTS = "WindCheckoutAttempts";
export const CHECKOUT_OUTBOX = "WindCheckoutOutbox";
// The counter, its document id and the index key live with the allocator so
// the manual-order flow and the web checkout share one sequence. Imported for
// local use and re-exported for the durable-flow tests; consumers that only
// need the constants import them from the allocator directly (a re-export of
// imported bindings did not survive the production bundle for track-order).
import {
  ORDER_NUMBER_COLLECTION,
  ORDER_SEQUENCE_ID,
  SEQUENCE_FLOOR,
  orderNumberIndexId,
} from "@/lib/orderNumberAllocation";

export { ORDER_NUMBER_COLLECTION, ORDER_SEQUENCE_ID, orderNumberIndexId };
export class CheckoutPersistenceError extends Error {
  constructor(code, status, message) { super(message); this.code = code; this.status = status; }
}
const fail = (code, status = 400, message = "تعذر تأكيد الطلب. راجع بياناتك وحاول مرة أخرى.") => {
  throw new CheckoutPersistenceError(code, status, message);
};
const text = (value, length = 300) => String(value || "").trim().slice(0, length);

// بيانات مطابقة ميتا وقت الإنشاء: كوكيز (_fbp/_fbc)، رابط المصدر، وعنوان
// العميل والـuser agent. تُحفظ على المحاولة **قبل** التحويل لكاشير، لأن
// الويب هوك ومهمة الـoutbox مالهمش وصول لطلب العميل الأصلي ولا لكوكيزه.
//
// الشكل بيتفحص هنا قبل التخزين: قيمة مشوهة أو طويلة أو من مصدر تاني ما
// بتتحفظش، فما توصلش ميتا ولا تتعامل معاها كقيمة صالحة.
const FBP_PATTERN = /^fb\.\d{1,3}\.\d{10,16}\.[A-Za-z0-9_.-]{1,64}$/;
const FBC_PATTERN = /^fb\.\d{1,3}\.\d{10,16}\.[A-Za-z0-9_.-]{1,200}$/;
const PRODUCTION_SOURCE_HOSTS = new Set(["windeg.com", "www.windeg.com"]);
const IPV4_PATTERN = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6_PATTERN = /^[0-9a-fA-F]{0,4}(:[0-9a-fA-F]{0,4}){2,7}$/;

// عنوان العميل: IPv4 أو IPv6 بس. أي شيء تاني (نص، هوست، رأس مختلط) بيتشال.
function sanitizeClientIp(value) {
  const ip = text(value, 64);
  if (!ip) return "";
  if (IPV4_PATTERN.test(ip)) return ip.split(".").every((part) => Number(part) <= 255) ? ip : "";
  return IPV6_PATTERN.test(ip) ? ip : "";
}

// الـuser agent: بيتشال منه أي حرف تحكم، والطول محدود لأنه بيتخزن على المحاولة.
function sanitizeUserAgent(value) {
  return text(String(value || "").replace(/[\u0000-\u001f\u007f]/g, ""), 400);
}

export function sanitizeMetaCookies(value) {
  const fbp = text(value?.fbp, 200);
  const fbc = text(value?.fbc, 500);
  const source = text(value?.sourceUrl, 300);
  const ip = sanitizeClientIp(value?.ip);
  const ua = sanitizeUserAgent(value?.ua);
  const out = {};
  if (FBP_PATTERN.test(fbp)) out.fbp = fbp;
  if (FBC_PATTERN.test(fbc)) out.fbc = fbc;
  if (ip) out.ip = ip;
  if (ua) out.ua = ua;
  for (const key of ["visitorHash", "accountHash", "db", "ge"]) {
    if (/^[0-9a-f]{64}$/.test(String(value?.[key] || ""))) out[key] = value[key];
  }
  if (source) {
    try {
      const url = new URL(source);
      if (url.protocol === "https:" && PRODUCTION_SOURCE_HOSTS.has(url.hostname.toLowerCase())) out.sourceUrl = url.toString();
    } catch (_) { /* رابط مش صالح: ما بنحفظش مصدر */ }
  }
  return Object.keys(out).length ? out : null;
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => [k, canonical(value[k])]));
  return value;
}
export async function checkoutFingerprint(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonical(value))));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Called by the gated server route only after rollout protections are installed.
 * The caller may only start payment once this returns persisted=true.
 * Canonical snapshot and jobs are private. Orders is a compatibility projection.
 */
export async function persistVerifiedCheckout(input, { store = serverOrderStore, verify = verifyCheckoutQuote, now = () => new Date(), isManualTestOrder = false } = {}) {
  const { orderId, paymentMethod, quoteToken } = input || {};
  if (typeof orderId !== "string" || !/^WIND-[A-Za-z0-9-]{8,100}$/.test(orderId)) fail("INVALID_CHECKOUT_ID");
  if (!["card", "cod", "instapay"].includes(paymentMethod)) fail("INVALID_PAYMENT_METHOD");
  // بعد نجاح حفظ الطلب: تعليم مسودة السلة المؤجّلة `converted` — خطوة منفصلة
  // لا ترمي، فلا يمكن أن تفشل الطلب ولا ترجعه. (المسودة تحت رقم مشتق WIND-A-.)
  // مسودة السلة تُعلَّم `converted` عند إنشاء الطلب فقط. مسار البطاقة لا ينشئ
  // طلبًا عند الإرسال، فتبقى المسودة «متروكة» حتى يُثبت الدفع.
  const finish = async (result) => {
    if (result.paymentMethod !== "card") await markAbandonedDraftConvertedQuietly({ orderId, store });
    return result;
  };
  // معرّفات منطقة بوسطة: بتحددها الراوت على السيرفر (مش من المتصفح) وبتتكتب
  // على الطلب بس. مش داخلة في البصمة ولا التسعير ولا الدفع.
  const bostaArea = sanitizeBostaAreaFields(input.bostaAreaFields);
  const metaCookies = sanitizeMetaCookies(input.meta);
  const form = input.formData || {};
  const customer = {
    email: text(form.email, 120).toLowerCase(), phone: text(form.phone, 30),
    firstName: text(form.firstName, 80), lastName: text(form.lastName, 80),
    address: text(form.address), landmark: text(form.landmark), city: text(form.city, 100),
    governorate: text(form.governorate, 100), postalCode: text(form.postalCode, 20), altPhone: text(form.altPhone, 30),
  };
  if (!/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(customer.email) ||
      customer.phone.replace(/\D/g, "").length < 11 || !customer.firstName || !customer.address || !customer.city || !customer.governorate) fail("INVALID_CHECKOUT_CUSTOMER");
  let quote;
  let expired = false;
  try {
    quote = await verify(quoteToken, orderId);
    if (!quote) {
      // Expired signatures can authenticate replay of an existing identical attempt,
      // never authorize creating a new order at an obsolete price.
      quote = await verify(quoteToken, orderId, { allowExpired: true });
      expired = Boolean(quote);
    }
  }
  catch (_) { fail("CHECKOUT_VERIFICATION_UNAVAILABLE", 503, "تعذر التحقق من تسعير الطلب حالياً. لم يبدأ الدفع. حاول لاحقاً."); }
  if (!quote) fail("INVALID_CHECKOUT_QUOTE", 409, "انتهت صلاحية التسعير. راجع الإجمالي ثم أعد المحاولة.");
  if (![quote.subtotal, quote.discount ?? 0, quote.shipping, quote.total].every(v => Number.isFinite(Number(v)) && Number(v) >= 0) ||
      Math.abs(Number(quote.total) - (Number(quote.subtotal) - Number(quote.discount || 0) + Number(quote.shipping))) > 0.01 ||
      !Array.isArray(quote.lineItems) || !quote.lineItems.length) fail("INVALID_CHECKOUT_FINANCIALS", 409);

  // The integration must bind welcome eligibility to the same identity in the signed quote.
  if (quote.customerIdentity?.governorate !== customer.governorate || quote.customerIdentity?.email !== customer.email ||
      String(quote.customerIdentity?.phone || "").replace(/\D/g, "") !== customer.phone.replace(/\D/g, "")) {
    fail("CHECKOUT_IDENTITY_MISMATCH", 409, "تغيرت بيانات العميل. أعد التحقق من الخصم والإجمالي.");
  }
  const financials = {
    subtotal: Number(quote.subtotal), discount: Number(quote.discount || 0), shipping: Number(quote.shipping), total: Number(quote.total),
    currency: "EGP", lineItems: quote.lineItems, cartItems: quote.cartItems || [],
    discountLines: quote.discountLines || [], discountSource: quote.discountSource || "none",
    appliedPromo: quote.appliedPromo || null, isFirstOrder: quote.isFirstOrder === true, appliedOffer: quote.appliedOffer || null,
    originalSubtotal: quote.originalSubtotal ?? quote.subtotal, productDiscountTotal: quote.productDiscountTotal || 0,
  };
  // Issued/expires-at token metadata deliberately excluded: same quote can be freshly signed on retry.
  const fingerprint = await checkoutFingerprint({ customer, financials, paymentMethod });
  // وضع الاختبار: نافذة مفتوحة + نفس الهوية اللي الشيك أوت بيبعتها، أو
  // علامة يدوية من الأدمن. الاختيار ده بيحصل **قبل** أي تخصيص لرقم الطلب،
  // فالطلب التجريبي ما بيستهلكش رقمًا ولا بيزوّد عدّادًا ولا بيدخل الإحصاءات.
  const testOrder = isManualTestOrder === true ||
    await testOrderForIdentity({ phone: customer.phone, email: customer.email, store });
  const receipt = async ({ data }) => {
    const rejectReplay = () => fail("CHECKOUT_ID_REUSED", 409, "هذا الطلب محفوظ ببيانات مختلفة. تحقق من حالته قبل بدء طلب جديد.");
    if (data.fingerprint !== fingerprint) rejectReplay();
    let legacyTestReplay = false;
    if ((data.isTest === true) !== testOrder) {
      // Older manual test orders were marked only on the Orders projection.
      // Recover the existing receipt, never allocate a number or rewrite the record.
      if (!testOrder || Object.hasOwn(data, "isTest")) rejectReplay();
      const projection = await store.get("Orders", orderId);
      if (projection?.data?.isTest !== true) rejectReplay();
      legacyTestReplay = true;
    }
    return await finish({ persisted: true, replay: true, ...(legacyTestReplay ? { legacyTestReplay: true } : {}), orderId, ...(validDisplayNumber(data.orderNumber) ? { orderNumber: data.orderNumber } : {}), status: data.status, paymentMethod: data.paymentMethod, financials: data.financials });
  };
  // محاولة بطاقة لم تُدفع ولم يصدر لها طلب: العميل أغلق البوابة وغيّر طريقة الدفع
  // أو بياناته. تُستبدل في نفس المعرّف، فيبقى لكل معرّف طلب واحد على الأكثر،
  // ونجاح متأخر للبطاقة يقع في المراجعة (PAYMENT_METHOD_MISMATCH) ولا ينشئ طلبًا.
  const replaceable = (data) => !testOrder && data.isTest !== true && data.paymentMethod === "card" &&
    data.status === "pending_payment" && data.fingerprint !== fingerprint;
  try {
    const existing = await store.get(CHECKOUT_ATTEMPTS, orderId);
    // قبل استبدال محاولة بطاقة غير مدفوعة أو إعادة فتح البوابة لها: نسأل كاشير.
    // نجاح متأخر يُطبَّق بدل أن يضيع؛ والالتباس يمنع الاستبدال بدل أن يخمّن.
    const declined = Boolean(existing?.data?.cardDeclinedAt);
    // إعادة فتح البوابة لنفس المحاولة تبدأ دفعًا جديدًا: الرفض القديم لا يصلح دليلًا بعدها.
    if (declined && !replaceable(existing.data)) {
      await store.commit([{ collection: CHECKOUT_ATTEMPTS, id: orderId, version: existing.version, merge: true,
        data: { cardDeclinedAt: "" } }]);
    }
    // كاشير أبلغ السيرفر بالرفض: لا حاجة لسؤاله ولا للانتظار.
    if (!declined && existing?.data?.paymentMethod === "card" && existing.data.status === "pending_payment" && !testOrder) {
      const check = await lookupKashierOrder({ orderId });
      if (check.outcome === "paid") {
        const financials = existing.data.financials || {};
        const sameAmount = check.amount === null || Math.abs(check.amount - Number(financials.total)) <= 0.01;
        const sameCurrency = !check.currency || check.currency === String(financials.currency || "EGP").toUpperCase();
        if (sameAmount && sameCurrency) {
          // نفس مسار الويب هوك: نقطة الإنشاء الوحيدة، مرة واحدة لكل محاولة.
          const { ensurePaidOrder } = await import("@/lib/durablePaidOrder");
          const applied = await ensurePaidOrder({ orderId, transactionId: check.transactionId || "", store, now });
          if (applied?.ok) {
            // دفع مُثبت من كاشير: العميل يُرسل لصفحة الشكر بنفس نتيجة الدفع،
            // بلا المرور على تحقق البصمة (المحاولة هنا لم تُستبدل أصلًا).
            return await finish({ persisted: true, replay: true, orderId,
              ...(validDisplayNumber(applied.orderNumber) ? { orderNumber: applied.orderNumber } : {}),
              status: "paid", paymentMethod: "card", financials: existing.data.financials });
          }
        }
      }
      // لا حجب إطلاقًا: أي محاولة جديدة (كارت أو غيره) تمضي فورًا. الخصم
      // المتأخر على محاولة استُبدلت تمسكه شبكة الأمان فيُعلَّم الطلب مدفوعًا
      // (applyLateCardPayment) أو يُحوَّل للمراجعة، فلا يضيع دفع ولا يُحصَّل مرتين.
      // دفع أكّده كاشير ولم نستطع تطبيقه هنا لا يوقف العميل — يُسجَّل للمراجعة.
      if (check.outcome === "paid") {
        console.error(JSON.stringify({ event: "kashier_paid_not_applied", orderId }));
      }
    }
    if (existing && (expired || !replaceable(existing.data))) return await receipt(existing);
    if (expired) fail("INVALID_CHECKOUT_QUOTE", 409, "انتهت صلاحية التسعير. راجع الإجمالي ثم أعد المحاولة.");
    // ربط دائم بحساب جوجل (خارج البصمة حتى لا يغيّرها الدخول أو الخروج).
    const googleAccount = !testOrder && /^\d{5,64}$/.test(String(input.accountGoogleSub || ""))
      ? { accountGoogleSub: String(input.accountGoogleSub) } : {};
    // ── البطاقة: محاولة فقط، بلا طلب وبلا رقم طلب ───────────────────────
    // لا يُنشأ مستند Orders ولا يُصرف رقم قبل إثبات الدفع. المحاولة وحدها هي
    // ما يحمل التسعير والعميل، والطلب يُنشأ في durablePaidOrder عند أول دليل
    // على نجاح الدفع (الويب هوك أو الرجوع الموقَّع)، مرة واحدة بمفتاح المحاولة.
    if (paymentMethod === "card") {
      const accountPhone = testOrder ? "" : normalizeAccountPhone(input.accountPhone);
      const record = {
        schemaVersion: 1, orderId, fingerprint, paymentMethod, customer, financials,
        status: "pending_payment", createdAt: now().toISOString(),
        // علامة الطلب التجريبي لازم تعيش من المحاولة لحد إسقاط Orders بعد
        // الدفع، وإلا Purchase بيتحسب على طلب تجريبي في ميتا.
        ...(testOrder ? { isTest: true } : {}),
        ...(bostaArea ? { bostaArea } : {}),
        ...(metaCookies ? { meta: metaCookies } : {}),
        ...(accountPhone ? { accountPhone } : {}),
        ...googleAccount,
      };
      try {
        await store.commit([{ collection: CHECKOUT_ATTEMPTS, id: orderId, data: record,
          ...(existing ? { version: existing.version } : { create: true }) }]);
      } catch (error) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const recovered = await store.get(CHECKOUT_ATTEMPTS, orderId);
          if (recovered && !replaceable(recovered.data)) return await finish(await receipt(recovered));
        }
        throw error;
      }
      return await finish({ persisted: true, replay: false, orderId, status: "pending_payment", paymentMethod, financials });
    }
    // Allocation, mapping and order creation share a single CAS-protected commit.
    // Retries after a lost acknowledgement recover by UUID, never increment alone.
    for (let allocation = 0; allocation < 8; allocation++) {
      const committed = await store.get(CHECKOUT_ATTEMPTS, orderId);
      if (committed && !replaceable(committed.data)) return await receipt(committed);
      const sequence = testOrder ? null : await store.get(ORDER_NUMBER_COLLECTION, ORDER_SEQUENCE_ID);
      // يبدأ الترقيم من 1851 (تكملة متجر شوبيفاي)، والعداد ممكن يكون أقل
      // من كده لو اتظبط يدويًا — الحد الأدنى بيتحسب في كل الأحوال.
      const lastNumber = sequence ? sequence.data.lastNumber : SEQUENCE_FLOOR;
      if (!testOrder && (!Number.isSafeInteger(lastNumber) || lastNumber < SEQUENCE_FLOOR || lastNumber >= Number.MAX_SAFE_INTEGER)) {
        fail("ORDER_SEQUENCE_INVALID", 503, "تعذر إصدار رقم الطلب حالياً. حاول لاحقاً بنفس المحاولة.");
      }
      const orderNumber = testOrder ? undefined : lastNumber + 1;
      const orderIdentity = testOrder ? { isTest: true } : { orderNumber };
      const timestamp = now().toISOString();
      const status = paymentMethod === "card" ? "pending_payment" : "confirmed";
      const record = { schemaVersion: 1, orderId, ...orderIdentity, fingerprint, paymentMethod, customer, financials, status, createdAt: timestamp, ...googleAccount, ...(metaCookies ? { meta: metaCookies } : {}) };
      const projection = {
        Name: orderId, ...(testOrder ? { isTest: true } : { "Order Number": orderNumber }), Email: customer.email, Phone: customer.phone, "Alternate Phone": customer.altPhone,
        "Billing Name": `${customer.firstName} ${customer.lastName}`, "Shipping Address1": `${customer.address}${customer.landmark ? ` - ${customer.landmark}` : ""}`,
        "Shipping City": customer.city, "Shipping Province": customer.governorate, "Shipping Phone": customer.phone, "Shipping Zip": customer.postalCode,
        Subtotal: financials.subtotal, Shipping: financials.shipping, Total: financials.total, Currency: financials.currency,
        "Financial Status": paymentMethod === "card" ? "pending_payment" : "pending", "Payment Method": paymentMethod,
        "Created at": getCairoTimestamp(), data_source: "WIND_Web", "Server Checkout Version": 1,
        "Discount Amount": financials.discount, "Discount Type": financials.discountSource,
        "Discount Label": financials.discountLines.map(line => line.label).join(" + "), "Discount Breakdown": financials.discountLines,
        "Free Shipping Applied": financials.shipping === 0, lineItems: financials.lineItems,
        ...bostaArea,
        ...googleAccount,
      };
      const jobs = paymentMethod === "card" ? [] : [
        ...(testOrder ? [] : ["customer_counters"]), "customer_whatsapp", "admin_email", "customer_email", "admin_push",
        // Purchase من السيرفر، بنفس event_id اللي المتصفح بيبعته. الطلب
        // التجريبي ما بيدخلش ميتا أبدًا، زي ما المتصفح بيعمل بالظبط.
        ...(testOrder ? [] : ["meta_purchase"]),
      ];
      const writes = [
        ...(testOrder ? [] : [{ collection: ORDER_NUMBER_COLLECTION, id: ORDER_SEQUENCE_ID,
          ...(sequence ? { version: sequence.version } : { create: true }),
          data: { lastNumber: orderNumber, updatedAt: timestamp } },
        { collection: ORDER_NUMBER_COLLECTION, id: orderNumberIndexId(orderNumber), create: true,
          data: { orderId, orderNumber, createdAt: timestamp } }]),
        { collection: CHECKOUT_ATTEMPTS, id: orderId, data: record,
          ...(committed ? { version: committed.version } : { create: true }) },
        // Never overwrite an older/browser-created order using the same key.
        { collection: "Orders", id: orderId, data: projection, create: true },
        ...jobs.map(type => ({ collection: CHECKOUT_OUTBOX, id: `${orderId}.${type}`, create: true,
          data: { schemaVersion: 1, orderId, type, state: "pending", attempts: 0, createdAt: timestamp, nextAttemptAt: timestamp } })),
      ];
      // ── ربط الطلب بالحساب (التصميم ٤.١) ──
      // العميل المسجَّل فقط: رقم الحساب يصل من الراوت بعد التحقق من كوكي
      // الجلسة. الزائر لا يمرّ من هنا ولا تُضاف له كتابة واحدة، والطلبات
      // التجريبية اليدوية لا تُربط.
      // الكتابة تُضاف إلى نفس الـcommit: فشلها يفشل الطلب كله، فلا يبقى رابط
      // بلا طلب ولا طلب بلا رابط. لا شيء كُتب، فإعادة المحاولة بنفس المعرّف
      // آمنة، وهي المسار الذي يعالجه الـcatch أدناه أصلًا.
      const accountPhone = testOrder ? "" : normalizeAccountPhone(input.accountPhone);
      if (accountPhone) {
        const link = await buildNewOrderLinkWrites({
          orderId, accountPhone, customerId: accountPhone,
          orderNumber, orderCreatedAt: timestamp, at: timestamp,
        });
        writes.push(...link.writes);
      }
      try { await store.commit(writes); }
      catch (error) {
        // Commit response may be lost after a successful atomic write. Always resolve by key.
        for (let attempt = 0; attempt < 2; attempt++) {
          const recovered = await store.get(CHECKOUT_ATTEMPTS, orderId);
          if (recovered && !replaceable(recovered.data)) return await finish(await receipt(recovered));
        }
        if (error.code === "ORDER_WRITE_CONFLICT") {
          // A pre-existing projection or number mapping is not ours to overwrite.
          if (await store.get("Orders", orderId)) fail("CHECKOUT_CONFLICT", 409, "الطلب قيد التحقق. أعد المحاولة بنفس رقم الطلب، ولا تبدأ دفعاً جديداً.");
          if (testOrder) throw error;
          const latest = await store.get(ORDER_NUMBER_COLLECTION, ORDER_SEQUENCE_ID);
          if ((latest?.data.lastNumber ?? 1000) === lastNumber) fail("ORDER_SEQUENCE_CONFLICT", 503, "تعذر إصدار رقم الطلب حالياً. حاول لاحقاً بنفس المحاولة.");
          continue;
        }
        throw error;
      }
      return await finish({ persisted: true, replay: false, orderId, ...orderIdentity, status, paymentMethod, financials });
    }
    fail("CHECKOUT_CONFLICT", 409, "الطلب قيد التحقق. أعد المحاولة بنفس رقم الطلب، ولا تبدأ دفعاً جديداً.");
  } catch (error) {
    if (error instanceof CheckoutPersistenceError) throw error;
    console.error(JSON.stringify({ event: "checkout_persistence_failed", orderId, code: error instanceof OrderStoreError ? error.code : "UNEXPECTED_STORAGE_ERROR" }));
    fail("CHECKOUT_STORAGE_UNAVAILABLE", 503, "تعذر حفظ الطلب بأمان الآن. لم يبدأ الدفع. احتفظ بالسلة وحاول لاحقاً.");
  }
}

/** Signed quote is a bearer credential. Returns status only, never customer/source details.
 * Expiry does not block a customer checking a charge; signature and order binding still apply.
 */
export async function readCheckoutStatus({ orderId, quoteToken }, { store = serverOrderStore, verify = verifyCheckoutQuote } = {}) {
  const quote = await verify(quoteToken, orderId, { allowExpired: true });
  if (!quote) fail("INVALID_CHECKOUT_CREDENTIAL", 401);
  const order = await store.get(CHECKOUT_ATTEMPTS, orderId);
  if (!order) return { orderId, status: "not_found" };
  if (quote.customerIdentity?.email !== order.data.customer.email ||
      String(quote.customerIdentity?.phone || "").replace(/\D/g, "") !== order.data.customer.phone.replace(/\D/g, "") ||
      Number(quote.total) !== order.data.financials.total) fail("CHECKOUT_CREDENTIAL_MISMATCH", 401);
  return { orderId, ...(validDisplayNumber(order.data.orderNumber) ? { orderNumber: order.data.orderNumber } : {}), status: order.data.status, paymentMethod: order.data.paymentMethod, total: order.data.financials.total, currency: order.data.financials.currency };
}
