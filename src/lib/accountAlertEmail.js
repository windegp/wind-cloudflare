// ============================================
// 📧 تنبيه إيميل — عدّاد أكواد الحساب اليومي
// ============================================
//
// بيستخدم نفس مسار البريد الموجود في المشروع: Resend (RESEND_API_KEY)،
// ونفس المُرسل EMAIL_FROM، ونفس مستلم الأدمن ADMIN_EMAIL — مفيش عنوان جديد.
// (نفس المسار اللي بيستخدمه إشعار الطلب الجديد ورسالة نموذج التواصل.)
//
// القواعد:
//   - إيميل واحد في اليوم كحد أقصى: الحاجز الحقيقي هو علامة alerted على
//     عدّاد اليوم (CAS)، وفوقها Idempotency-Key عند المزوّد.
//   - بيفشل بهدوء: أي خطأ بيرجع { ok:false } وعمره ما يرمي — إرسال الكود
//     مايتعلقش بمشكلة في البريد.

import { ADMIN_EMAIL, EMAIL_FROM, SITE_NAME } from "@/lib/constants";

/** المستلم: عنوان الأدمن الموجود في المشروع (نفس نموذج التواصل وإشعار الطلب). */
export const OTP_ALERT_RECIPIENT = ADMIN_EMAIL;

const RESEND_URL = "https://api.resend.com/emails";

/** يبني موضوع ونص التنبيه (نص + HTML بسيط). */
export function buildOtpDailyAlertEmail({ day, count, threshold, ceiling }) {
  const subject = `تنبيه: ${count} كود تحقق أُرسل اليوم (${day}) — ${SITE_NAME}`;
  const lines = [
    `عدد أكواد التحقق المرسلة اليوم (${day}) وصل إلى ${count}.`,
    `عتبة التنبيه: ${threshold} · السقف اليومي: ${ceiling}.`,
    "بعد السقف يتم رفض كل طلبات الأكواد الجديدة تلقائيًا حتى بداية يوم جديد (UTC).",
    "إن كان الرقم أعلى من المتوقع، راجع الطلبات في لوحة Cloudflare (حدث account_otp) وحدود الهاتف والـIP.",
  ];
  const text = lines.join("\n");
  const html = `<div dir="rtl" style="font-family:system-ui,sans-serif;line-height:1.9;color:#111">
    <h2 style="margin:0 0 12px">تنبيه أكواد التحقق اليومي</h2>
    ${lines.map((line) => `<p style="margin:0 0 8px">${line}</p>`).join("")}
  </div>`;
  return { subject, text, html };
}

/**
 * يرسل تنبيه اليوم. بيرجع { ok, id } أو { ok:false, error } — بدون أي throw.
 */
export async function sendOtpDailyAlertEmail({
  day,
  count,
  threshold,
  ceiling,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const apiKey = String(env?.RESEND_API_KEY ?? "").trim();
  if (!apiKey) return { ok: false, error: "email_not_configured" };
  if (typeof fetchImpl !== "function") return { ok: false, error: "email_unavailable" };

  const { subject, text, html } = buildOtpDailyAlertEmail({ day, count, threshold, ceiling });
  try {
    const response = await fetchImpl(RESEND_URL, {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `account-otp-alert-${day}`,
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: OTP_ALERT_RECIPIENT,
        subject,
        text,
        html,
      }),
    });
    if (!response?.ok) return { ok: false, error: "email_rejected" };
    const result = await response.json().catch(() => ({}));
    return typeof result?.id === "string" && result.id
      ? { ok: true, id: result.id }
      : { ok: false, error: "email_unverifiable" };
  } catch {
    return { ok: false, error: "email_failed" };
  }
}
