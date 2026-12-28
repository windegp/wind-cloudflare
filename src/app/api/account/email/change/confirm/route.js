// ============================================
// ✉️ خطوة ٢: تأكيد الكود ونقل الهوية
// ============================================
//
// POST /api/account/email/change/confirm  { email, code }
//   - لازم جلسة قايمة، والكود يخص البريد الجديد نفسه.
//   - ٥ محاولات كحد أقصى، وعمر الكود ١٠ دقايق (نفس قواعد أكواد الدخول).
//   - النجاح: نقل الهوية في commit واحد، ثم إبطال كل الجلسات ومسح الكوكي.
//     العميل يدخل تاني بالبريد الجديد — تحويل جلسة قايمة لهوية جديدة من غير
//     تحقق جديد هو تغيير هوية صامت، وده اللي بنمنعه.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { EMAIL_CODE_MAX_ATTEMPTS, emailCodeSecret, hashEmailCode, normalizeCodeEmail, normalizeEmailCode } from "@/lib/emailCode";
import { readEmailCodeRecord, incrementEmailCodeAttempts, deleteEmailCodeRecord } from "@/lib/emailCodeStore";
import { attemptsRemaining } from "@/lib/emailCodeLimits";
import { timingSafeEqual } from "@/lib/otp";
import { clearSessionCookieHeader } from "@/lib/customerSession";
import { revokeSessions } from "@/lib/sessionEpoch";
import { applyEmailChange, readEmailSession } from "@/lib/accountEmailChange";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };

function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_EMAIL_CODE_VERIFY");
  if (limited) return limited;

  const session = await readEmailSession(request).catch(() => null);
  if (!session) return reply({ success: false, error: "signed_out" }, 401);
  if (session.google) return reply({ success: false, error: "google_email_fixed" }, 400);

  let body = {};
  try { body = await request.json(); } catch { return reply({ success: false, error: "invalid_request" }, 400); }

  const email = normalizeCodeEmail(body?.email);
  const code = normalizeEmailCode(body?.code);
  if (!email) return reply({ success: false, error: "invalid_email" }, 400);
  if (!code) return reply({ success: false, error: "invalid_code" }, 400);

  const secret = emailCodeSecret();
  if (!secret) return reply({ success: false, error: "code_not_configured" }, 503);

  const now = Date.now();
  const record = await readEmailCodeRecord({ email, secret });
  const data = record?.data || {};
  if (!record) return reply({ success: false, error: "code_expired" }, 400);
  if (Number(data.expiresAt || 0) <= now) {
    await deleteEmailCodeRecord({ email, secret }).catch(() => false);
    return reply({ success: false, error: "code_expired" }, 400);
  }
  if (Number(data.attempts || 0) >= EMAIL_CODE_MAX_ATTEMPTS) {
    return reply({ success: false, error: "too_many_attempts" }, 429);
  }

  const expected = String(data.codeHash || "");
  const actual = await hashEmailCode({ code, email, secret });
  if (!actual || !expected || !timingSafeEqual(expected, actual)) {
    const attempts = await incrementEmailCodeAttempts({ email, secret, now }).catch(() => 0);
    const left = attemptsRemaining(attempts);
    return reply({ success: false, error: left > 0 ? "invalid_code" : "too_many_attempts", attemptsRemaining: left }, left > 0 ? 400 : 429);
  }

  // الكود صحيح: يتشال الأول عشان ما يتستخدمش مرتين، حتى لو النقل نفسه فشل.
  await deleteEmailCodeRecord({ email, secret }).catch(() => false);

  const result = await applyEmailChange({ fromEmail: session.email, toEmail: email, phone: session.phone, now });
  if (!result.ok) {
    return reply({ success: false, error: result.error }, result.error === "email_in_use" ? 409 : 400);
  }

  await revokeSessions(session.record).catch(() => []);
  return NextResponse.json(
    { success: true, email, signedOut: true, emails: result.emails },
    { status: 200, headers: { ...HEADERS, "Set-Cookie": clearSessionCookieHeader() } },
  );
}
