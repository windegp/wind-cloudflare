import { processCheckoutJob } from "@/lib/checkoutOutbox";

/**
 * تنفيذ مهام الطلب فور حفظه، داخل نفس الطلب.
 *
 * حفظ الطلب يكتب الطلب واللقطة والمهام في commit واحد (`durableCheckout.js`)،
 * ثم يعود الرد. كان تنفيذ المهام (إيميل التأكيد، عدّادات العميل، إشعار الأدمن)
 * ينتظر مُشغّلًا دوريًا، فتأخير الإيميل يعتمد على وجود المُشغّل. هنا تُنفَّذ في
 * نفس الطلب بعد الـcommit مباشرة عبر `waitUntil`، والمُشغّل يبقى شبكة أمان
 * للفشل فقط.
 *
 * الضمانات:
 *  - لا أثر قبل حفظ الطلب: تُنادى بعد نجاح `persistVerifiedCheckout` فقط،
 *    و`processCheckoutJob` نفسه يرفض التنفيذ إن لم يكن مستند المحاولة
 *    `confirmed`/`paid` (`checkoutOutbox.js:49`).
 *  - فشل مهمة لا يمسّ الطلب: كل مهمة في try/catch، والفشل يُسجَّل حالة
 *    `retry`/`review` في مستند المهمة كما يفعل المُشغّل.
 *  - لا تنفيذ مزدوج: الحجز (lease) وشرط النسخة داخل `processCheckoutJob`
 *    يمنعان المُشغّل من إعادة ما نُفِّذ هنا، والعكس.
 */
// ترتيب التنفيذ مقصود: الواتساب بعد `customer_counters` (اللي بيصرف رقم الطلب
// ويكتب العدّادات) وقبل الإيميلات، عشان الرسالة تخرج ورقم الطلب موجود.
// كان `customer_whatsapp` مسجَّل في المهام (durableCheckout.js:226) وبس؛
// المنفّذ الفوري ما كانش بيعرف نوعه، فالمهمة كانت تفضل `pending` للأبد
// والرسالة ما تخرجش أبدًا على مسار الشيك آوت الحالي.
// آخر القائمة: Purchase من السيرفر. لو النوع ناقص هنا، المهمة بتتكتب
// (durableCheckout.js / durablePaidOrder.js) والمنفّذ الفوري ما بيعرفهاش،
// فتفضل pending لحد المُشغّل الدوري — ده كان بيأخّر الإرسال بدل ما يمنعه.
export const ORDER_OUTBOX_TYPES = ["customer_counters", "customer_whatsapp", "admin_email", "customer_email", "admin_push", "meta_purchase"];

/** معرّفات مهام الطلب — نفس صيغة الإنشاء `{orderId}.{type}`. */
export function orderOutboxJobIds(orderId) {
  return ORDER_OUTBOX_TYPES.map((type) => `${orderId}.${type}`);
}

/**
 * ينفّذ مهام طلب واحد بالترتيب. لا يرمي: كل نتيجة تُرجَع، والفشل يبقى في
 * مستند المهمة ليلتقطه المُشغّل.
 */
export async function runOrderOutboxInline({ orderId, store, handlers, now, jobIds } = {}) {
  const ids = Array.isArray(jobIds) && jobIds.length ? jobIds : orderOutboxJobIds(orderId);
  const results = {};
  for (const id of ids) {
    try {
      results[id] = await processCheckoutJob(id, {
        ...(store ? { store } : {}),
        ...(handlers ? { handlers } : {}),
        ...(now ? { now } : {}),
      });
    } catch (error) {
      // مهمة غير موجودة (طلب بطاقة أو تجريبي) أو خطأ قراءة: لا نرمي.
      results[id] = { state: "inline_skipped", code: error?.code || "UNEXPECTED" };
    }
  }
  return results;
}
