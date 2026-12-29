// ============================================
// ✅ التحقق من كود البريد وفتح جلسة
// ============================================
//
// POST /api/account/email-code/verify  { email, code }
//
//   - ٥ محاولات كحد أقصى للسجل الواحد، وبعدها 429 too_many_attempts.
//   - الكود عمره ١٠ دقايق؛ المنتهي بيتشال.
//   - المقارنة constant-time على HMAC مربوط بالبريد.
//   - النجاح: حذف السجل (كود أحادي الاستخدام) + إنشاء جلسة + كوكي HttpOnly.
//   - البريد في الجلسة **متحقَّق** لأنه اتأكد بالكود: ده وحده اللي بيفتح طلبات
//     البريد القديمة. أي رقم هاتف غير متحقق ما بيفتحش أي طلب.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { EMAIL_CODE_MAX_ATTEMPTS, emailCodeSecret, hashEmailCode, normalizeCodeEmail, normalizeEmailCode } from "@/lib/emailCode";
import { readEmailCodeRecord, incrementEmailCodeAttempts, deleteEmailCodeRecord } from "@/lib/emailCodeStore";
import { attemptsRemaining } from "@/lib/emailCodeLimits";
import { timingSafeEqual } from "@/lib/otp";
import { writeSession } from "@/lib/otpStore";
import { newSessionId, sessionCookieHeader, SESSION_TTL_MS } from "@/lib/customerSession";
import { registerNewCustomer } from "@/lib/newCustomerRegistration";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error, status = 400, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return fail("forbidden", 403);

  const limited = await enforceRateLimit(request, "ACCOUNT_EMAIL_CODE_VERIFY");
  if (limited) return limited;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return fail("invalid_request", 400);
  }

  const email = normalizeCodeEmail(body?.email);
  const code = normalizeEmailCode(body?.code);
  if (!email) return fail("invalid_email", 400);
  if (!code) return fail("invalid_code", 400);

  const secret = emailCodeSecret();
  if (!secret) return fail("code_not_configured", 503);

  const now = Date.now();
  const record = await readEmailCodeRecord({ email, secret });
  if (!record) return fail("code_expired", 400);

  // سجل تالف (محاولات مش رقم، أو تاريخ انتهاء مش رقم) = مرفوض، مش مفتوح.
  const attempts = Number(record.data?.attempts ?? 0);
  if (!Number.isFinite(attempts) || attempts < 0) return fail("too_many_attempts", 429);
  if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) return fail("too_many_attempts", 429);

  const expiresAt = Number(record.data?.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    await deleteEmailCodeRecord({ email, secret }).catch(() => false);
    return fail("code_expired", 400);
  }

  const storedHash = String(record.data?.codeHash || "");
  if (!/^[0-9a-f]{64}$/.test(storedHash)) {
    await deleteEmailCodeRecord({ email, secret }).catch(() => false);
    return fail("code_expired", 400);
  }

  const candidate = await hashEmailCode({ code, email, secret });
  if (!candidate) return fail("code_not_configured", 503);

  // الخطوة الذرّية: تزويد المحاولة قبل المقارنة. لو ما اتحفظتش، منرفضش
  // الكود ولا بنكمّل — لأننا مش قادرين نضمن إن المحاولة اتسجلت.
  const attemptsNow = await incrementEmailCodeAttempts({ email, secret, now });
  if (attemptsNow === null) {
    console.error(JSON.stringify({ event: "account_email_code", code: "ATTEMPT_COUNTER_UNAVAILABLE", ip: getClientIP(request) || null }));
    return fail("verify_unavailable", 503);
  }
  if (attemptsNow > EMAIL_CODE_MAX_ATTEMPTS) {
    console.error(JSON.stringify({ event: "account_email_code", code: "VERIFY_LOCKED", attempts: attemptsNow }));
    return fail("too_many_attempts", 429);
  }

  if (!timingSafeEqual(candidate, storedHash)) {
    console.error(JSON.stringify({
      event: "account_email_code",
      code: "VERIFY_FAILED",
      remaining: attemptsRemaining(attemptsNow, EMAIL_CODE_MAX_ATTEMPTS),
    }));
    return fail("invalid_code", 400, { attemptsRemaining: attemptsRemaining(attemptsNow, EMAIL_CODE_MAX_ATTEMPTS) });
  }

  // كود أحادي الاستخدام: يتشال قبل إنشاء الجلسة، فإعادة استخدامه مستحيلة.
  await deleteEmailCodeRecord({ email, secret }).catch(() => false);

  const sessionId = newSessionId();
  const stored = await writeSession(sessionId, {
    method: "email",
    email,
    emailVerifiedAt: now,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    ip: getClientIP(request) || "",
  });
  if (!stored) return fail("session_failed", 503);

  const cookie = await sessionCookieHeader({ sessionId, secret: process.env.ACCOUNT_SESSION_SECRET });
  if (!cookie) return fail("session_not_configured", 503);

  // أول تحقق ناجح = عميل يظهر في الأدمن فورًا، قبل أي طلب، مع مصدره.
  // فشل الإنشاء/الإشعار لا يفشل الدخول، لكنه يتسجل.
  try {
    await registerNewCustomer({ email, source: body?.source || "account_page", now });
  } catch (error) {
    console.error(JSON.stringify({ event: "account_email_code", code: "CUSTOMER_DOCUMENT_FAILED", detail: error?.code || "UNEXPECTED" }));
  }

  console.error(JSON.stringify({ event: "account_email_code", code: "VERIFIED" }));

  return NextResponse.json({ success: true }, { status: 200, headers: { ...HEADERS, "Set-Cookie": cookie } });
}
