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
import { readOtpRecord, bumpOtpAttempts, deleteOtpRecord } from "@/lib/otpStore";
import { writeSession } from "@/lib/otpStore";
import { attemptsRemaining, isLockedOut } from "@/lib/otpLimits";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { newSessionId, sessionCookieHeader, SESSION_TTL_MS } from "@/lib/customerSession";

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

  const attempts = Number(record.data?.attempts || 0);
  if (isLockedOut(attempts)) return fail("too_many_attempts", 429);

  if (Number(record.data?.expiresAt || 0) <= now) {
    await deleteOtpRecord(phone).catch(() => {});
    return fail("code_expired", 400);
  }

  const candidate = await hashOtpCode({ code, phone, secret: process.env.OTP_HASH_SECRET });
  if (!candidate) return fail("otp_not_configured", 503);

  if (!timingSafeEqual(candidate, String(record.data?.codeHash || ""))) {
    const used = await bumpOtpAttempts(phone, { outcome: "wrong", now });
    const remaining = attemptsRemaining(used ?? attempts + 1);
    console.error(JSON.stringify({
      event: "account_otp",
      code: "VERIFY_FAILED",
      remaining,
      ip: getClientIP(request) || null,
    }));
    return fail("invalid_code", 400, { attemptsRemaining: remaining });
  }

  await deleteOtpRecord(phone).catch(() => {});

  const sessionId = newSessionId();
  const expiresAt = now + SESSION_TTL_MS;
  const stored = await writeSession(sessionId, {
    phone,
    createdAt: now,
    expiresAt,
    ip: getClientIP(request) || "",
  });
  if (!stored) return fail("session_failed", 503);

  const cookie = await sessionCookieHeader({ sessionId, secret: process.env.ACCOUNT_SESSION_SECRET });
  if (!cookie) return fail("session_not_configured", 503);

  console.error(JSON.stringify({ event: "account_otp", code: "VERIFIED" }));

  return NextResponse.json(
    { success: true },
    { status: 200, headers: { ...HEADERS, "Set-Cookie": cookie } },
  );
}
