// ============================================
// ✉️ خطوة ١: كود على البريد الجديد
// ============================================
//
// POST /api/account/email/change/request  { email }
//   - لازم جلسة قايمة.
//   - البريد الجديد لازم يكون متاح (مفيش حساب ولا سجل أسماء بيه).
//   - الكود بيتبعت بنفس مسار أكواد الدخول (نفس التخزين المُهشَّر ونفس الحدود).
//   - الغرض مسجّل `change_email` عشان ما يتلخبطش مع كود دخول.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { EMAIL_CODE_RESEND_SECONDS, EMAIL_CODE_TTL_MS, emailCodeSecret, generateEmailCode, hashEmailCode, normalizeCodeEmail } from "@/lib/emailCode";
import { readEmailCodeRecord, writeEmailCodeRecord, deleteEmailCodeRecord } from "@/lib/emailCodeStore";
import { checkEmailCodeAllowed, recordEmailCodeSend } from "@/lib/emailCodeLimits";
import { sendLoginCodeEmail } from "@/lib/accountMail";
import { isEmailFree, readEmailSession } from "@/lib/accountEmailChange";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error, status = 400, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return fail("forbidden", 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_EMAIL_CODE_REQUEST");
  if (limited) return limited;

  const session = await readEmailSession(request).catch(() => null);
  if (!session) return fail("signed_out", 401);
  // بريد جوجل ملك جوجل: ما بنقدرش نغيّره من عندنا.
  if (session.google) return fail("google_email_fixed", 400);

  let body = {};
  try { body = await request.json(); } catch { return fail("invalid_request", 400); }

  const email = normalizeCodeEmail(body?.email);
  if (!email) return fail("invalid_email", 400);
  if (email === String(session.email || "").toLowerCase()) return fail("same_email", 400);

  const secret = emailCodeSecret();
  if (!secret) return fail("code_not_configured", 503);

  if (!(await isEmailFree(email))) return fail("email_in_use", 409);

  const ip = getClientIP(request) || "";
  const now = Date.now();
  const existing = await readEmailCodeRecord({ email, secret });
  const allowed = await checkEmailCodeAllowed({ address: email, ip, lastSentAt: Number(existing?.data?.sentAt || 0) || null, now, secret });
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
    data: { codeHash, createdAt: now, sentAt: now, expiresAt: now + EMAIL_CODE_TTL_MS, attempts: 0, lastOutcome: "sent", ip, purpose: "change_email" },
  });
  if (!saved) return fail("resend_wait", 429, { retryAfterSeconds: 1 });

  const sent = await sendLoginCodeEmail({ to: email, code, ttlMinutes: Math.round(EMAIL_CODE_TTL_MS / 60000) });
  if (!sent.ok) {
    await deleteEmailCodeRecord({ email, secret }).catch(() => false);
    return fail("send_failed", 502);
  }
  await recordEmailCodeSend({ address: email, ip, now, secret }).catch(() => 0);

  return NextResponse.json({
    success: true,
    expiresInSeconds: Math.round(EMAIL_CODE_TTL_MS / 1000),
    resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS,
  }, { status: 200, headers: HEADERS });
}
