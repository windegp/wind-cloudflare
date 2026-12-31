// ============================================
// 🧾 ADMIN MANUAL ORDER API — إنشاء طلب يدوي (عملاء الرسائل)
// ============================================
//
// الطلب بيتعمل بنفس مسار التشيك آوت بالظبط، من غير أي لمس لكوده:
//   1. التسعير: createServerCheckoutQuote (نفس محرك الموقع: العروض،
//      الكود، خصم أول طلب، الشحن بالمحافظة). مفيش أي سعر من المتصفح.
//   2. التوكن: signCheckoutQuote — نفس توقيع /api/checkout-quote.
//   3. الحفظ: persistVerifiedCheckout — نفس رقم الطلب، نفس الـOrders
//      projection، ونفس وظايف التسليم في الـoutbox.
//   4. التسليم: بنشغّل وظايف الطلب فورًا (إيميل الأدمن + إيميل تأكيد
//      العميل + إشعار FCM + عدّادات العميل) بدل ما نستنى الـcron.
//   5. Meta: Purchase من السيرفر بـaction_source=chat وevent_id ثابت، ومن هوست
//      إنتاجي فقط (windeg.com / www.windeg.com).
//
// التكرار: الصفحة بتبعت مفتاح محاولة (requestId)، والـorderId مشتق منه،
// فإعادة الإرسال بنفس المفتاح بترجع نفس الطلب (replay) ومش بتنشئ طلب
// تاني ولا بتستهلك عدّاد تاني.
//
// COD وInstaPay بس: طلب بطاقة يدوي هيفضل pending_payment للأبد.

import { resolveCheckoutBostaArea } from "@/lib/bostaCheckoutArea";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/apiGuards";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { CheckoutPersistenceError, persistVerifiedCheckout } from "@/lib/durableCheckout";
import { signCheckoutQuote } from "@/lib/checkoutQuoteToken";
import { createServerCheckoutQuote, CheckoutQuoteError } from "@/lib/serverCheckoutPricing";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
import { processCheckoutJob } from "@/lib/checkoutOutbox";
import { sendManualOrderPurchase } from "@/lib/metaPurchaseEvent";
import { recordManualOrderCreator } from "@/lib/manualOrderAudit";
import { ManualOrderError, normalizeManualOrderInput } from "@/lib/manualOrder";

// البكسل إنتاجي فقط: نفس مبدأ Production Hosts المطبّق في
// src/app/api/fb-track/route.js (PRODUCTION_HOSTS + requestHostname) ونفس
// الهوستين المفحوصين في src/app/layout.js.
// القائمة مكتوبة هنا بدل ما تتشارك مع fb-track، لأن نطاق التعديل كان إغلاق مسار
// الطلبات اليدوية بس، فـ/api/fb-track ما اتلمسش خالص.
const PRODUCTION_HOSTS = new Set(["windeg.com", "www.windeg.com"]);

function requestHostname(request) {
  try {
    return new URL(request.url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export const dynamic = "force-dynamic";

// الواتساب بعد `customer_counters` (اللي بيصرف رقم الطلب) وقبل الإيميلات:
// نفس مهام الـoutbox اللي بيسجّلها persistVerifiedCheckout (durableCheckout.js:226)،
// وكان ناقص هنا فماكانش بيتنفّذ على الطلب اليدوي خالص.
const DELIVERY_JOBS = ["customer_counters", "customer_whatsapp", "admin_email", "customer_email", "admin_push"];

function fail(error, status, message) {
  return NextResponse.json({ success: false, error, message }, { status, headers: { "Cache-Control": "no-store, private" } });
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) return fail(auth.reason || "unauthorized", auth.status === 403 ? 403 : 401);

  const limited = await enforceRateLimit(request, "CREATE_ORDER");
  if (limited) return limited;

  let input;
  try {
    input = normalizeManualOrderInput(await request.json().catch(() => ({})));
  } catch (error) {
    if (error instanceof ManualOrderError) return fail(error.code, error.status, error.message);
    throw error;
  }

  let quote;
  try {
    quote = await createServerCheckoutQuote({
      cartItems: input.cartItems,
      governorate: input.customer.governorate,
      customerEmail: input.customer.email,
      customerPhone: input.customer.phone,
      promoCode: input.promoCode,
      offersEnvironment: "production",
    });
    // نفس ربط الهوية اللي بيعمله /api/checkout-quote قبل التوقيع.
    quote.customerIdentity = {
      email: input.customer.email,
      phone: input.customer.phone.replace(/\D/g, ""),
      governorate: input.customer.governorate,
    };
  } catch (error) {
    if (error instanceof CheckoutQuoteError) {
      return fail("quote_rejected", error.status || 400, error.message);
    }
    console.error("[admin/manual-order] quote failed:", error?.message || error);
    return fail("quote_failed", 500, "تعذر حساب سعر الطلب. حاول تاني.");
  }

  let persisted;
  try {
    const quoteToken = await signCheckoutQuote(quote, input.orderId);
    // نفس منطق الشيك آوت: لو اسم المنطقة مطابق لمنطقة بوسطة في المحافظة،
    // الطلب بيتحفظ بكودها.
    const bostaAreaFields = await resolveCheckoutBostaArea({
      city: input.customer.city,
      governorate: input.customer.governorate,
    });
    persisted = await persistVerifiedCheckout({
      orderId: input.orderId,
      paymentMethod: input.paymentMethod,
      quoteToken,
      formData: input.customer,
      bostaAreaFields: bostaAreaFields || undefined,
    }, { isManualTestOrder: input.isTest });
  } catch (error) {
    if (error instanceof CheckoutPersistenceError) {
      return fail(error.code, error.status, error.message);
    }
    console.error("[admin/manual-order] persist failed:", error?.message || error);
    return fail("order_persist_failed", 503, "تعذر حفظ الطلب. لم يتم إنشاء أي طلب — حاول تاني.");
  }

  // ——— مين أنشأ الطلب ———
  // كتابة إضافية على نفس مستند الطلب (merge + شرط النسخة). بتحاول كمان
  // في حالة الإعادة، لأن محاولة سابقة ممكن تكون حفظت الطلب ووقعت قبل
  // ما تكتب الأثر. أي فشل هنا ما بيفشّلش الطلب.
  const audit = persisted.legacyTestReplay
    ? { recorded: false, reason: "legacy_test_replay" }
    : await recordManualOrderCreator({ orderId: input.orderId, uid: auth.uid, role: auth.role });

  // Stored atomically with the order; the sequence is never reserved for this attempt.
  const testMarked = input.isTest;

  // ——— التسليم الفوري (أفضل جهد) ———
  // أي فشل هنا ما بيلغيش الطلب: الوظايف لسه في الـoutbox والـcron بيعيدها.
  // الطلب التجريبي بيتخطى عدّاد العميل (customer_counters) بس؛ الإيميلات
  // والإشعار بيفضلوا شغالين عشان تتجرب الدورة كاملة.
  const deliveryJobs = input.isTest
    ? DELIVERY_JOBS.filter((type) => type !== "customer_counters")
    : DELIVERY_JOBS;
  const delivery = { attempted: 0, sent: 0, failed: 0 };
  if (!persisted.replay) {
    const handlers = checkoutDeliveryHandlers();
    for (const type of deliveryJobs) {
      delivery.attempted += 1;
      try {
        const result = await processCheckoutJob(`${input.orderId}.${type}`, { handlers });
        if (["sent", "done"].includes(result?.state)) delivery.sent += 1;
        else delivery.failed += 1;
      } catch (error) {
        delivery.failed += 1;
        console.error("[admin/manual-order] delivery job failed:", type, error?.message || error);
      }
    }
  }

  // ——— Meta Purchase (أفضل جهد، مش بيفشّل الطلب) ———
  // لوحة التحكم بتفتح على نسخ المعاينة كمان، فمن غير الفحص ده الطلب اليدوي
  // اللي بيتعمل من windeg.pages.dev أو localhost بيبعت Purchase للبكسل
  // الإنتاجي. الفحص بيوقف الإرسال لـMeta بس: الطلب بيتعمل ويتحفظ عادي،
  // وسبب التخطي بيرجع في نفس الرد في meta.reason.
  const metaHostAllowed = PRODUCTION_HOSTS.has(requestHostname(request));
  const meta = !metaHostAllowed
    ? { sent: false, skipped: true, reason: "host_not_allowed" }
    : input.isTest
    ? { sent: false, skipped: true, reason: "test" }
    : persisted.replay
    ? { sent: false, skipped: true, reason: "replay" }
    : await sendManualOrderPurchase({
        orderId: input.orderId,
        customer: input.customer,
        financials: {
          total: quote.total,
          currency: "EGP",
          lineItems: quote.lineItems || [],
        },
      });

  return NextResponse.json(
    {
      success: true,
      orderId: input.orderId,
      orderNumber: persisted.orderNumber ?? null,
      status: persisted.status,
      replay: Boolean(persisted.replay),
      test: input.isTest,
      testMarked,
      paymentMethod: input.paymentMethod,
      totals: {
        subtotal: quote.subtotal,
        discount: quote.discount ?? 0,
        shipping: quote.shipping,
        total: quote.total,
      },
      delivery,
      meta,
      audit,
    },
    { headers: { "Cache-Control": "no-store, private" } },
  );
}
