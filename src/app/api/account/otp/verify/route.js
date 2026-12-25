// ============================================
// ✅ التحقق من كود واتساب وفتح جلسة
// ============================================
//
// POST /api/account/otp/verify  { phone, code }
//
//   - 3 محاولات كحد أقصى للسجل الواحد، وبعدها 429 too_many_attempts.
//   - الكود عمره 5 دقايق؛ المنتهي بيتشال.
//   - المقارنة constant-time على HMAC.
//   - النجاح: حذف السجل + إنشاء جلسة + كوكي HttpOnly.
//   - الرد ما فيهوش الكود ولا الـhash.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { hashOtpCode, normalizeOtpCode, timingSafeEqual } from "@/lib/otp";
import { readOtpRecord, incrementOtpAttempts, deleteOtpRecord } from "@/lib/otpStore";
import { writeSession } from "@/lib/otpStore";
import { attemptsRemaining, isLockedOut, OTP_LIMITS } from "@/lib/otpLimits";
import { normalizeAccountPhone, stampAccountLogin } from "@/lib/customerAccount";
import { newSessionId, sessionCookieHeader, SESSION_TTL_MS } from "@/lib/customerSession";
import { readGoogleSession } from "@/lib/googleProfile";
import { linkAccounts, LINK_ERROR } from "@/lib/accountLink";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error, status = 400, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return fail("forbidden", 403);
  if (!isAccountOtpEnabled()) return fail("accounts_disabled", 503);

  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return fail("invalid_request", 400);
  }

  const phone = normalizeAccountPhone(body?.phone);
  const code = normalizeOtpCode(body?.code);
  if (!phone) return fail("invalid_phone", 400);
  if (!code) return fail("invalid_code", 400);

  const now = Date.now();
  const record = await readOtpRecord(phone);
  if (!record) return fail("code_expired", 400);

  // سجل تالف (محاولات مش رقم، أو تاريخ انتهاء مش رقم) = مرفوض، مش مفتوح.
  const attempts = Number(record.data?.attempts ?? 0);
  if (!Number.isFinite(attempts) || attempts < 0) return fail("too_many_attempts", 429);
  if (isLockedOut(attempts)) return fail("too_many_attempts", 429);

  const expiresAt = Number(record.data?.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    await deleteOtpRecord(phone).catch(() => {});
    return fail("code_expired", 400);
  }

  const storedHash = String(record.data?.codeHash || "");
  if (!/^[0-9a-f]{64}$/.test(storedHash)) {
    await deleteOtpRecord(phone).catch(() => {});
    return fail("code_expired", 400);
  }

  const candidate = await hashOtpCode({ code, phone, secret: process.env.OTP_HASH_SECRET });
  if (!candidate) return fail("otp_not_configured", 503);

  // الخطوة الذرّية: تزويد المحاولة قبل المقارنة. لو ما اتحفظتش، منرفضش
  // الكود ولا بنكمّل — لأننا مش قادرين نضمن إن المحاولة اتسجلت.
  const attemptsNow = await incrementOtpAttempts(phone, { now });
  if (attemptsNow === null) {
    console.error(JSON.stringify({
      event: "account_otp",
      code: "ATTEMPT_COUNTER_UNAVAILABLE",
      ip: getClientIP(request) || null,
    }));
    return fail("verify_unavailable", 503);
  }
  if (attemptsNow > OTP_LIMITS.MAX_ATTEMPTS) {
    console.error(JSON.stringify({
      event: "account_otp",
      code: "VERIFY_LOCKED",
      attempts: attemptsNow,
      ip: getClientIP(request) || null,
    }));
    return fail("too_many_attempts", 429);
  }

  if (!timingSafeEqual(candidate, storedHash)) {
    console.error(JSON.stringify({
      event: "account_otp",
      code: "VERIFY_FAILED",
      remaining: attemptsRemaining(attemptsNow),
      ip: getClientIP(request) || null,
    }));
    return fail("invalid_code", 400, { attemptsRemaining: attemptsRemaining(attemptsNow) });
  }

  await deleteOtpRecord(phone).catch(() => {});

  // جلسة جوجل قائمة: الكود يثبت الرقم فيربط الحسابين، ولا يستبدل الجلسة.
  const google = await readGoogleSession(request);
  if (google) {
    const link = await linkAccounts({ googleSub: google.sub, phone, now });
    if (!link.ok) {
      console.error(JSON.stringify({ event: "account_link", code: "LINK_REJECTED", reason: link.error }));
      const taken = link.error === LINK_ERROR.PHONE_TAKEN || link.error === LINK_ERROR.GOOGLE_TAKEN;
      return fail(taken ? "phone_linked_elsewhere" : "link_failed", 409);
    }
    // تاريخ أول دخول للرقم كما في الدخول العادي — لا يفشل الربط إن فشل الختم.
    try {
      const stamp = await stampAccountLogin({ phone, now });
      console.error(JSON.stringify(stamp.stamped
        ? { event: "account_link", code: "ACCOUNT_DATE_STAMPED" }
        : { event: "account_link", code: "ACCOUNT_DATE_NOT_STAMPED", reason: stamp.reason }));
    } catch (_) {
      console.error(JSON.stringify({ event: "account_link", code: "ACCOUNT_DATE_STAMP_FAILED" }));
    }
    console.error(JSON.stringify({ event: "account_link", code: "LINKED", via: "otp", replay: link.replay }));
    return NextResponse.json({ success: true, linked: true }, { status: 200, headers: HEADERS });
  }

  const sessionId = newSessionId();
  const sessionExpiresAt = now + SESSION_TTL_MS;
  const stored = await writeSession(sessionId, {
    phone,
    createdAt: now,
    expiresAt: sessionExpiresAt,
    ip: getClientIP(request) || "",
  });
  if (!stored) return fail("session_failed", 503);

  const cookie = await sessionCookieHeader({ sessionId, secret: process.env.ACCOUNT_SESSION_SECRET });
  if (!cookie) return fail("session_not_configured", 503);

  // ختم تاريخ إنشاء الحساب عند أول دخول ناجح — لا يفشل الدخول إن فشل الختم.
  try {
    const stamp = await stampAccountLogin({ phone, now });
    console.error(JSON.stringify(stamp.stamped
      ? { event: "account_otp", code: "ACCOUNT_DATE_STAMPED" }
      : { event: "account_otp", code: "ACCOUNT_DATE_NOT_STAMPED", reason: stamp.reason }));
  } catch (_) {
    console.error(JSON.stringify({ event: "account_otp", code: "ACCOUNT_DATE_STAMP_FAILED" }));
  }

  console.error(JSON.stringify({ event: "account_otp", code: "VERIFIED" }));

  return NextResponse.json(
    { success: true },
    { status: 200, headers: { ...HEADERS, "Set-Cookie": cookie } },
  );
}
