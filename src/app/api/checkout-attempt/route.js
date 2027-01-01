import { readPurchaseIdentity } from "@/lib/metaPurchaseIdentity";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { persistVerifiedCheckout, CheckoutPersistenceError } from "@/lib/durableCheckout";
import { assertCheckoutPaymentConfiguration, checkoutIframeData } from "@/lib/checkoutPaymentSetup";
import { dispatchInBackground } from "@/lib/whatsappSend";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { runOrderOutboxInline } from "@/lib/checkoutInlineOutbox";
import { assertOrderStoreConfiguration } from "@/lib/serverOrderStore";
import { resolveCheckoutBostaArea } from "@/lib/bostaCheckoutArea";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { normalizeAccountPhone } from "@/lib/customerAccount";
export const dynamic = "force-dynamic";

// رقم الحساب للطلب الجديد: من كوكي الجلسة الموقّع، ثم مستند الجلسة المخزَّن.
// أي شك = "" (زائر). الربط راحة لا شرط بيع، فلا يوقف فشلُ قراءة الجلسة طلبًا
// أبدًا: الفشل هنا يعني طلبًا بلا رابط، لا خطأ في الشيب أوت.
import { readGoogleSession } from "@/lib/googleProfile";

async function readAccountPhone(request) {
  try {
    if (!isAccountOtpEnabled()) return "";
    const parsed = await verifySessionToken({
      token: request.cookies?.get?.(SESSION_COOKIE)?.value,
      secret: process.env.ACCOUNT_SESSION_SECRET,
    });
    if (!parsed) return "";
    const record = await readSession(parsed.sessionId);
    if (!record || !sessionIsValid(record, Date.now())) return "";
    return normalizeAccountPhone(record.data?.phone) || "";
  } catch (_) {
    return "";
  }
}
// كوكيز ميتا وقت الإنشاء: بتتحفظ على المحاولة قبل أي تحويل لكاشير، عشان
// الويب هوك يقدر يبعت Purchase لو كان هو أول من أكد الدفع.
//
// القراءة آمنة عن قصد: decodeURIComponent بيرمي على ترميز مش صالح، وكوكي
// مشوهة في المتصفح ما ينفعش توقف الشراء. أي فشل = قيمة غايبة، والطلب يمشي.
function readCookie(cookieHeader, name) {
  const match = String(cookieHeader || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch (_) {
    return undefined;
  }
}

// مصدر التحويل الفعلي: الصفحة اللي العميل كان واقف عليها وقت الإرسال.
// بيتمرر لـ persistVerifiedCheckout ويتحفظ مع الكوكيز، وبيتفحص هناك (https
// + هوست إنتاج) قبل أي تخزين.
function readSourceUrl(request) {
  const raw = request.headers.get("referer") || request.headers.get("origin") || "";
  return String(raw).slice(0, 300) || undefined;
}

// عنوان العميل: أول رأس موثوق موجود. Cloudflare بيحط cf-connecting-ip،
// والـx-forwarded-for أول قيمة فيه هي العميل. التطبيع والتحقق بيحصلوا في
// sanitizeMetaCookies قبل التخزين.
function readClientIp(request) {
  const forwarded = String(request.headers.get("x-forwarded-for") || "").split(",")[0];
  return String(request.headers.get("cf-connecting-ip") || forwarded || request.headers.get("x-real-ip") || "").trim();
}

export async function POST(request) {
  const headers = { "Cache-Control": "no-store, private" };
  if (process.env.CHECKOUT_DURABLE_ENABLED !== "true") return NextResponse.json({ error: "NOT_ENABLED" }, { status: 503, headers });
  const limited = await enforceRateLimit(request, "CREATE_ORDER"); if (limited) return limited;
  let orderId;
  try {
    const body = await request.json(); orderId = body?.orderId;
    assertOrderStoreConfiguration();
    // ── بوابات مستقلة، لا شرط واحد ──
    // كان المسار يرفض العمل إلا إذا كانت الاستعادة والويب هوك والسرّ كلها
    // مضبوطة، فلم يكن ممكنًا تشغيل الربط وحده. الآن لكل مرحلة بوابتها:
    //   • المسار المؤجّل: يحتاج المشروع الصحيح فقط.
    //   • الاستعادة: تحتاج علمها + سرًّا بطول ٣٢ على الأقل.
    //   • الويب هوك: يحتاجه **الدفع بالبطاقة** وحده، لأن إيصال كاشير لا يصل
    //     بدونه فيبقى الطلب معلّقًا إلى الأبد. الدفع عند الاستلام لا يحتاجه.
    const recoveryEnabled = process.env.CHECKOUT_RECOVERY_ENABLED === "true";
    const webhookEnabled = process.env.CHECKOUT_DURABLE_WEBHOOK_ENABLED === "true";
    if (process.env.FIREBASE_PROJECT_ID !== "wind-reviews") {
      throw new Error("DURABLE_CHECKOUT_PREREQUISITES_NOT_CONFIGURED");
    }
    if (recoveryEnabled && (process.env.CHECKOUT_RECOVERY_SECRET || "").length < 32) {
      throw new Error("DURABLE_CHECKOUT_PREREQUISITES_NOT_CONFIGURED");
    }
    if (body?.paymentMethod === "card" && !webhookEnabled) {
      throw new CheckoutPersistenceError("CARD_PAYMENTS_PAUSED", 503,
        "الدفع بالبطاقة غير متاح مؤقتًا. اختر الدفع عند الاستلام، أو حاول لاحقًا.");
    }
    // Missing payment config must be detected before creating a pending card order.
    assertCheckoutPaymentConfiguration(body?.paymentMethod);
    // كود منطقة بوسطة بيتحدد هنا على السيرفر، وأي قيمة جاية من المتصفح بتتجاهل.
    const bostaAreaFields = await resolveCheckoutBostaArea({ city: body?.formData?.city, governorate: body?.formData?.governorate });
    // الزائر: نفس النداء حرفًا بحرف، بلا أي حقل جديد.
    // المسجَّل: نفس الحقول + accountPhone، فيُضاف الرابط والأثر في نفس الـcommit.
    const accountPhone = await readAccountPhone(request);
    const accountGoogleSub = (await readGoogleSession(request))?.sub;
    // هوية الحساب من الكوكي وحدها؛ أي قيمة في جسم الطلب تُهمل.
    if (body) { delete body.accountPhone; delete body.accountGoogleSub; }
    const cookieHeader = request.headers.get("cookie") || "";
    // بيانات مطابقة ميتا تُقرأ هنا وقت إنشاء المحاولة وتُحفظ معها: وقت تنفيذ
    // مهمة الـoutbox (أو الويب هوك) مفيش طلب عميل أصلي، فلو مااتحفظتش دلوقتي
    // بتضيع. كلها من رؤوس الطلب على السيرفر — مفيش أي قيمة جاية من المتصفح.
    const meta = {
      fbp: readCookie(cookieHeader, "_fbp"),
      fbc: readCookie(cookieHeader, "_fbc"),
      sourceUrl: readSourceUrl(request),
      ip: readClientIp(request),
      ua: request.headers.get("user-agent") || "",
      ...(await readPurchaseIdentity(request, body?.visitorId)),
    };
    const result = accountPhone || accountGoogleSub
      ? await persistVerifiedCheckout({ ...body, bostaAreaFields: bostaAreaFields || undefined, meta, accountPhone, accountGoogleSub })
      : await persistVerifiedCheckout({ ...body, bostaAreaFields: bostaAreaFields || undefined, meta });
    // مهام الطلب (عدّادات العميل، إيميل الأدمن، إيميل العميل، إشعار الدفع) كانت
    // تنتظر مُشغّلًا دوريًا. الآن تُنفَّذ في نفس الطلب بعد نجاح الـcommit عبر
    // waitUntil: الإيميل والتأكيد في لحظتهما، والرد لا يتأخر، والمُشغّل يبقى
    // شبكة أمان للفشل فقط. طلب البطاقة لا ينشئ مهام، فلا شيء يُنفَّذ هنا.
    if (result.paymentMethod !== "card") {
      await dispatchInBackground(runOrderOutboxInline({
        orderId: result.orderId,
        handlers: checkoutDeliveryHandlers(),
      }));
    }
    const iframeData = result.paymentMethod === "card" && result.status === "pending_payment"
      ? await checkoutIframeData(result.orderId, result.financials.total) : undefined;
    return NextResponse.json({ success: true, orderId: result.orderId, ...(result.orderNumber ? { orderNumber: result.orderNumber } : {}), status: result.status, replay: result.replay, iframeData }, { headers });
  } catch (error) {
    const known = error instanceof CheckoutPersistenceError;
    console.error(JSON.stringify({ event: "checkout_attempt_failed", code: known ? error.code : "CHECKOUT_UNAVAILABLE" }));
    return NextResponse.json({ success: false, code: known ? error.code : "CHECKOUT_UNAVAILABLE", orderId: typeof orderId === "string" && /^WIND-[A-Za-z0-9-]{8,100}$/.test(orderId) ? orderId : undefined,
      error: known ? error.message : "تعذر تأكيد الطلب حالياً. احتفظ بالسلة ورقم الطلب وأعد المحاولة بنفس الرقم. لا تكرر الدفع قبل التحقق من حالته." },
      { status: known ? error.status : 503, headers });
  }
}
