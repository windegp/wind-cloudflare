// ============================================
// 🚦 حدود إرسال أكواد التحقق — عدّادات حقيقية
// ============================================
//
// KV مش مناسب هنا: eventually consistent وغير ذرّي، فالسقوف بتتعدّى
// بطلبات متوازية. العدّادات هنا في Firestore، وبتتزوّد بـFieldTransform
// ذرّي (increment) على مستند واحد لكل مفتاح، فمحاولتين متوازيتين
// بتتسجّلوا الاتنين.
//
//   WindAccountOtpCounters/phone_<أرقام>_<ساعة>   count
//   WindAccountOtpCounters/ip_<ip>_<ساعة>          count
//   WindAccountOtpCounters/day_<يوم>               count, alerted
//
// الساعة واليوم بتوقيت UTC (ثابت ومفهوم في اللوجات).
//
// الفاصل «_» مقصود: مدقّق معرّفات المستندات في serverOrderStore بيرفض أي
// حاجة خارج [A-Za-z0-9_.@+-]، والنقطتين الرأسيتين ممنوعة فيه — فأي معرّف
// فيهم كان بيرمي INVALID_ORDER_DOCUMENT_ID قبل توليد الكود وقبل أي إرسال.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { sendOtpDailyAlertEmail } from "@/lib/accountAlertEmail";

export const COUNTER_COLLECTION = "WindAccountOtpCounters";

export const OTP_LIMITS = Object.freeze({
  MAX_ATTEMPTS: 3,
  RESEND_SECONDS: 60,
  PHONE_PER_HOUR: 5,
  IP_PER_HOUR: 10,
  DAILY_SEND_CEILING: 200,
  DAILY_ALERT_THRESHOLD: 150,
});

/** السقف اليومي قابل للتغيير من البيئة (رقم صحيح موجب فقط). */
export function dailyCeiling(env = process.env) {
  const raw = Number(env?.ACCOUNT_OTP_DAILY_CEILING);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : OTP_LIMITS.DAILY_SEND_CEILING;
}

export function hourKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 13).replace(/[-:T]/g, "");
}

export function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/** جزء آمن للمعرّف: نفس سماحية مدقّق serverOrderStore، وIPv6 بيتحوّل لشرطات سفلية. */
function idPart(value) {
  return String(value ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 64);
}

export function phoneCounterId(phone, now = Date.now()) {
  return `phone_${idPart(phone)}_${hourKey(now)}`;
}

export function ipCounterId(ip, now = Date.now()) {
  return `ip_${idPart(ip)}_${hourKey(now)}`;
}

export function dayCounterId(now = Date.now()) {
  return `day_${dayKey(now)}`;
}

/** قراءة عدّاد: { count, alerted } — صفر لو مش موجود. */
export async function readCounter(id, { store = serverOrderStore } = {}) {
  const record = await store.get(COUNTER_COLLECTION, id);
  return {
    count: Number(record?.data?.count || 0),
    alerted: record?.data?.alerted === true,
    version: record?.version ?? null,
    exists: Boolean(record),
  };
}

/**
 * زيادة ذرّية بمقدار 1 ثم قراءة القيمة الجديدة.
 * FieldTransform على مستند مش موجود بتنشئه، فمفيش حالة "مش موجود".
 */
export async function bumpCounter(id, { store = serverOrderStore } = {}) {
  await store.commit([{
    collection: COUNTER_COLLECTION,
    id,
    transform: [{ fieldPath: "count", increment: 1 }],
  }]);
  const after = await store.get(COUNTER_COLLECTION, id);
  return Number(after?.data?.count || 0);
}

/** يعلّم العدّاد اليومي إن التنبيه اتبعت (مرة واحدة في اليوم). */
export async function markDailyAlerted(id, count, { store = serverOrderStore } = {}) {
  const record = await store.get(COUNTER_COLLECTION, id);
  if (!record) return false;
  if (record.data?.alerted === true) return false;
  try {
    await store.commit([{
      collection: COUNTER_COLLECTION,
      id,
      version: record.version,
      merge: true,
      data: { alerted: true, alertedAt: Date.now(), alertedCount: count },
    }]);
    return true;
  } catch {
    return false;
  }
}

/**
 * هل نسمح بطلب كود جديد دلوقتي؟
 * بيرجع { ok: true } أو { ok: false, reason, retryAfterSeconds? }.
 * reasons: resend_wait | phone_hourly | ip_hourly | daily_ceiling
 */
export async function checkRequestAllowed({
  phone,
  ip,
  lastSentAt = null,
  now = Date.now(),
  env = process.env,
  store = serverOrderStore,
} = {}) {
  if (lastSentAt && Number.isFinite(Number(lastSentAt))) {
    const elapsed = now - Number(lastSentAt);
    const waitMs = OTP_LIMITS.RESEND_SECONDS * 1000;
    if (elapsed >= 0 && elapsed < waitMs) {
      return {
        ok: false,
        reason: "resend_wait",
        retryAfterSeconds: Math.max(1, Math.ceil((waitMs - elapsed) / 1000)),
      };
    }
  }
  if (phone) {
    const { count } = await readCounter(phoneCounterId(phone, now), { store });
    if (count >= OTP_LIMITS.PHONE_PER_HOUR) return { ok: false, reason: "phone_hourly" };
  }
  if (ip) {
    const { count } = await readCounter(ipCounterId(ip, now), { store });
    if (count >= OTP_LIMITS.IP_PER_HOUR) return { ok: false, reason: "ip_hourly" };
  }
  const daily = await readCounter(dayCounterId(now), { store });
  if (daily.count >= dailyCeiling(env)) return { ok: false, reason: "daily_ceiling" };
  return { ok: true };
}

/**
 * يسجّل إرسالًا ناجحًا: يزوّد عدّادات الهاتف والـIP واليوم.
 * بيرجع { dailyCount, alert } — alert = true أول مرة اليوم يعدّي العتبة.
 */
export async function recordSend({
  phone,
  ip,
  now = Date.now(),
  env = process.env,
  store = serverOrderStore,
  sendAlert = sendOtpDailyAlertEmail,
} = {}) {
  if (phone) await bumpCounter(phoneCounterId(phone, now), { store });
  if (ip) await bumpCounter(ipCounterId(ip, now), { store });
  const dayId = dayCounterId(now);
  const dailyCount = await bumpCounter(dayId, { store });
  const threshold = OTP_LIMITS.DAILY_ALERT_THRESHOLD;
  let alert = false;
  if (dailyCount >= threshold) {
    // العلامة (CAS) هي الحاجز: يوم واحد = تنبيه واحد مهما حصل تزامن.
    alert = await markDailyAlerted(dayId, dailyCount, { store });
    if (alert) {
      const ceiling = dailyCeiling(env);
      console.error(JSON.stringify({
        event: "account_otp",
        code: "DAILY_THRESHOLD_REACHED",
        day: dayKey(now),
        count: dailyCount,
        threshold,
        ceiling,
      }));
      // البريد بعد العلامة وبهدوء: فشل الإرسال مايوقفش طلب الكود أبدًا.
      try {
        const mailed = await sendAlert({ day: dayKey(now), count: dailyCount, threshold, ceiling, env });
        console.error(JSON.stringify({
          event: "account_otp",
          code: mailed?.ok ? "DAILY_ALERT_EMAIL_SENT" : "DAILY_ALERT_EMAIL_FAILED",
          error: mailed?.ok ? undefined : mailed?.error,
        }));
      } catch {
        console.error(JSON.stringify({ event: "account_otp", code: "DAILY_ALERT_EMAIL_FAILED", error: "unexpected" }));
      }
    }
  }
  return { dailyCount, alert };
}

/** هل المحاولات لسه مسموحة؟ (3 محاولات كحد أقصى) */
export function attemptsRemaining(attempts) {
  const used = Number(attempts || 0);
  return Math.max(0, OTP_LIMITS.MAX_ATTEMPTS - used);
}

export function isLockedOut(attempts) {
  return attemptsRemaining(attempts) === 0;
}
