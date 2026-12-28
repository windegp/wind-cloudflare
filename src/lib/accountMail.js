// ============================================
// 📧 بريد الحساب — نفس مسار المشروع (Resend)
// ============================================
//
// نفس المسار المستخدم في إشعارات الطلبات وتنبيه الأكواد: Resend REST
// (RESEND_API_KEY)، ونفس المُرسل EMAIL_FROM — مفيش مزوّد جديد ولا عنوان جديد.
// الدوال ما بترميش: أي فشل بيرجع { ok:false }، والمسار اللي بينادي بيتعامل معاه.

import { EMAIL_FROM, SITE_NAME } from "@/lib/constants";

const RESEND_URL = "https://api.resend.com/emails";
export const ACCOUNT_MAIL_FROM = EMAIL_FROM;

function siteUrl(env = process.env) {
  const base = String(env?.NEXT_PUBLIC_SITE_URL || env?.SITE_URL || "https://www.windeg.com").trim().replace(/\/+$/, "");
  return base;
}

async function send({ to, subject, text, html, idempotencyKey, env = process.env, fetchImpl = globalThis.fetch }) {
  const apiKey = String(env?.RESEND_API_KEY ?? "").trim();
  if (!apiKey) return { ok: false, error: "email_not_configured" };
  if (typeof fetchImpl !== "function") return { ok: false, error: "email_unavailable" };
  try {
    const response = await fetchImpl(RESEND_URL, {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: ACCOUNT_MAIL_FROM, to, subject, text, html }),
    });
    if (!response?.ok) return { ok: false, error: "email_rejected" };
    const result = await response.json().catch(() => ({}));
    return typeof result?.id === "string" && result.id ? { ok: true, id: result.id } : { ok: false, error: "email_unverifiable" };
  } catch {
    return { ok: false, error: "email_failed" };
  }
}

export function buildVerificationEmail({ link }) {
  const subject = `أكّد بريدك الإلكتروني — ${SITE_NAME}`;
  const lines = [
    "أهلًا بك.",
    "لتأكيد بريدك الإلكتروني وإظهار سجل طلباتك، افتح الرابط التالي:",
    link,
    "الرابط صالح لمدة ٤٨ ساعة. لو لم تنشئ حسابًا، تجاهل هذه الرسالة.",
  ];
  const text = lines.join("\n");
  const html = `<div dir="rtl" style="font-family:system-ui,sans-serif;line-height:1.9;color:#111">
    <h2 style="margin:0 0 12px">تأكيد البريد الإلكتروني</h2>
    <p>لتأكيد بريدك الإلكتروني وإظهار سجل طلباتك، اضغط الرابط:</p>
    <p><a href="${link}" style="color:#1D4ED8">تأكيد البريد الإلكتروني</a></p>
    <p style="color:#6B7280;font-size:13px">الرابط صالح لمدة ٤٨ ساعة. لو لم تنشئ حسابًا، تجاهل هذه الرسالة.</p>
  </div>`;
  return { subject, text, html };
}

export function buildResetEmail({ link }) {
  const subject = `إعادة تعيين كلمة المرور — ${SITE_NAME}`;
  const lines = [
    "وصلنا طلب لإعادة تعيين كلمة المرور على حسابك.",
    "افتح الرابط التالي لتعيين كلمة مرور جديدة:",
    link,
    "الرابط صالح لمدة ساعة واحدة. لو ما طلبتش إعادة التعيين، تجاهل الرسالة — كلمة المرور الحالية لم تتغير.",
  ];
  const text = lines.join("\n");
  const html = `<div dir="rtl" style="font-family:system-ui,sans-serif;line-height:1.9;color:#111">
    <h2 style="margin:0 0 12px">إعادة تعيين كلمة المرور</h2>
    <p>لتغيير كلمة المرور، اضغط الرابط:</p>
    <p><a href="${link}" style="color:#1D4ED8">تعيين كلمة مرور جديدة</a></p>
    <p style="color:#6B7280;font-size:13px">الرابط صالح لمدة ساعة. لو ما طلبتش إعادة التعيين، تجاهل الرسالة.</p>
  </div>`;
  return { subject, text, html };
}

export async function sendVerificationEmail({ to, token, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const link = `${siteUrl(env)}/api/account/verify-email?token=${encodeURIComponent(String(token || ""))}`;
  const { subject, text, html } = buildVerificationEmail({ link });
  return send({ to, subject, text, html, env, fetchImpl });
}

export async function sendResetEmail({ to, token, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const link = `${siteUrl(env)}/account/reset?token=${encodeURIComponent(String(token || ""))}`;
  const { subject, text, html } = buildResetEmail({ link });
  return send({ to, subject, text, html, env, fetchImpl });
}

// ── كود الدخول بالبريد ───────────────────────────────────────────────────
// نفس المسار (Resend) ونفس المُرسل. الكود في النص والـHTML، وبلا أي رابط
// دخول مباشر: الرمز وحده هو اللي بيفتح الجلسة، وما ينفعش يتسرّب من رابط
// بيتحفظ في المتصفح أو بيتشارك بالغلط.

export function buildLoginCodeEmail({ code, ttlMinutes = 10 }) {
  const subject = `رمز الدخول إلى حسابك — ${SITE_NAME}`;
  const lines = [
    "أهلًا بك.",
    "رمز الدخول الخاص بك هو:",
    String(code || ""),
    `الرمز صالح لمدة ${ttlMinutes} دقائق، ويُستخدم مرة واحدة فقط.`,
    "إن لم تطلب هذا الرمز، تجاهل هذه الرسالة، ولا تشاركه مع أي شخص.",
  ];
  const text = lines.join("\n");
  const html = `<div dir="rtl" style="font-family:system-ui,sans-serif;line-height:1.9;color:#111">
    <h2 style="margin:0 0 12px">رمز الدخول</h2>
    <p>رمز الدخول الخاص بك هو:</p>
    <p style="font-size:28px;font-weight:700;letter-spacing:8px;direction:ltr;margin:12px 0">${String(code || "")}</p>
    <p style="color:#6B7280;font-size:13px">الرمز صالح لمدة ${ttlMinutes} دقائق، ويُستخدم مرة واحدة فقط.</p>
    <p style="color:#6B7280;font-size:13px">إن لم تطلب هذا الرمز، تجاهل هذه الرسالة، ولا تشاركه مع أي شخص.</p>
  </div>`;
  return { subject, text, html };
}

export async function sendLoginCodeEmail({ to, code, ttlMinutes = 10, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const { subject, text, html } = buildLoginCodeEmail({ code, ttlMinutes });
  return send({ to, subject, text, html, env, fetchImpl });
}
