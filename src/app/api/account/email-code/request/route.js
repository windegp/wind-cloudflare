// ============================================
// 📨 طلب كود دخول على البريد الإلكتروني
// ============================================
//
// POST /api/account/email-code/request  { email }
//
// القواعد:
//   - نفس الأصل، وحد IP عام (KV) قبل أي قراءة.
//   - كود ٦ أرقام على السيرفر، بيتخزّن HMAC بس، وبيتبعت بـResend لنفس مسار
//     المشروع (مفيش مزوّد جديد، ومفيش رسالة واتساب — التكلفة صفر لكل دخول).
//   - الرد واحد دايمًا: ما بيكشفش إن كان للبريد حساب ولا لأ، ولا بيرجّع الكود.
//   - حدود: ٦٠ ثانية بين الطلبات، ٥/ساعة للبريد، ١٥/ساعة للـIP، ٣٠٠/يوم للموقع.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { EMAIL_CODE_TTL_MS, EMAIL_CODE_RESEND_SECONDS, emailCodeSecret, generateEmailCode, hashEmailCode, normalizeCodeEmail } from "@/lib/emailCode";
import { readEmailCodeRecord, writeEmailCodeRecord, deleteEmailCodeRecord, deleteExpiredEmailCodes } from "@/lib/emailCodeStore";
import { deleteExpiredSessions } from "@/lib/otpStore";
import { checkEmailCodeAllowed, recordEmailCodeSend } from "@/lib/emailCodeLimits";
import { sendLoginCodeEmail } from "@/lib/accountMail";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error, status = 400, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return fail("forbidden", 403);

  const limited = await enforceRateLimit(request, "ACCOUNT_EMAIL_CODE");
  if (limited) return limited;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return fail("invalid_request", 400);
  }

  const email = normalizeCodeEmail(body?.email);
  if (!email) return fail("invalid_email", 400);

  const secret = emailCodeSecret();
  if (!secret) return fail("code_not_configured", 503);

  const ip = getClientIP(request) || "";
  const now = Date.now();

  const existing = await readEmailCodeRecord({ email, secret });
  const lastSentAt = Number(existing?.data?.sentAt || 0) || null;

  const allowed = await checkEmailCodeAllowed({ address: email, ip, lastSentAt, now, secret });
  if (!allowed.ok) {
    return fail(allowed.reason, 429, allowed.retryAfterSeconds ? { retryAfterSeconds: allowed.retryAfterSeconds } : {});
  }

  const code = generateEmailCode();
  if (!code) return fail("code_generation_failed", 500);

  const codeHash = await hashEmailCode({ code, email, secret });
  if (!codeHash) return fail("code_not_configured", 503);

  const saved = await writeEmailCodeRecord({
    email,
    secret,
    data: {
      codeHash,
      createdAt: now,
      sentAt: now,
      expiresAt: now + EMAIL_CODE_TTL_MS,
      attempts: 0,
      lastOutcome: "sent",
      ip,
      purpose: "signin",
    },
  });
  // تعارض كتابة = طلب تاني سبقنا لنفس البريد في نفس اللحظة.
  if (!saved) return fail("resend_wait", 429, { retryAfterSeconds: 1 });

  const sent = await sendLoginCodeEmail({ to: email, code, ttlMinutes: Math.round(EMAIL_CODE_TTL_MS / 60000) });
  if (!sent.ok) {
    // الكود مالوش لازمة لو مابعتش: نمسح السجل عشان مايفضلش سجل ميت.
    await deleteEmailCodeRecord({ email, secret }).catch(() => false);
    console.error(JSON.stringify({ event: "account_email_code", code: "SEND_FAILED", error: sent.error }));
    return fail("send_failed", 502);
  }

  await recordEmailCodeSend({ address: email, ip, now, secret }).catch(() => 0);
  console.error(JSON.stringify({ event: "account_email_code", code: "SENT" }));

  // تنظيف opportunistic: دفعات محدودة، والفشل مش مؤثر.
  await deleteExpiredEmailCodes(now).catch(() => 0);
  await deleteExpiredSessions(now).catch(() => 0);

  return NextResponse.json(
    {
      success: true,
      expiresInSeconds: Math.round(EMAIL_CODE_TTL_MS / 1000),
      resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS,
    },
    { status: 200, headers: HEADERS },
  );
}
