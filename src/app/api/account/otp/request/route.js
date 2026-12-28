// ============================================
// 📨 طلب كود تحقق على واتساب
// ============================================
//
// POST /api/account/otp/request  { phone }
//
// القواعد:
//   - المفتاح ACCOUNT_OTP_ENABLED لازم يكون "true"، وإلا 503 accounts_disabled.
//   - نفس الأصل + حد IP (KV) + عدّادات Firestore حقيقية (هاتف/ساعة، IP/ساعة، يوم).
//   - الكود بيتولّد على السيرفر، بيتخزّن HMAC بس، وبيتبعت لـMeta.
//   - الرد ما فيهوش الكود ولا أي تفاصيل عن وجود الرقم في النظام.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { canSendOtp } from "@/lib/accountFlags";
import { generateOtpCode, hashOtpCode, OTP_TTL_MS } from "@/lib/otp";
import { readOtpRecord, writeOtpRecord, deleteExpiredOtps, deleteExpiredSessions } from "@/lib/otpStore";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";
import { checkRequestAllowed, recordSend } from "@/lib/otpLimits";
import { normalizeAccountPhone } from "@/lib/customerAccount";
import { sendWhatsAppAuthTemplate } from "@/lib/whatsappSend";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error, status = 400, extra = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return fail("forbidden", 403);
  if (!canSendOtp()) return fail("accounts_disabled", 503);

  const limited = await enforceRateLimit(request, "ACCOUNT_OTP");
  if (limited) return limited;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return fail("invalid_request", 400);
  }

  const phone = normalizeEgyptMobile(body?.phone);
  if (!phone) return fail("invalid_phone", 400);

  const ip = getClientIP(request) || "";
  const now = Date.now();

  // سجل قديم: بيحدد إعادة الإرسال (60 ثانية) وبيمسح المحاولات السابقة.
  const existing = await readOtpRecord(phone);
  const lastSentAt = Number(existing?.data?.sentAt || 0) || null;

  const allowed = await checkRequestAllowed({ phone, ip, lastSentAt, now });
  if (!allowed.ok) {
    const status = allowed.reason === "resend_wait" ? 429 : 429;
    return fail(allowed.reason, status, allowed.retryAfterSeconds ? { retryAfterSeconds: allowed.retryAfterSeconds } : {});
  }

  const code = generateOtpCode();
  if (!code) return fail("code_generation_failed", 500);

  const codeHash = await hashOtpCode({ code, phone, secret: process.env.OTP_HASH_SECRET });
  if (!codeHash) return fail("otp_not_configured", 503);

  const saved = await writeOtpRecord(phone, {
    phone,
    codeHash,
    createdAt: now,
    sentAt: now,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastOutcome: "sent",
    ip,
  });
  if (!saved) return fail("resend_wait", 429, { retryAfterSeconds: 1 });

  const sent = await sendWhatsAppAuthTemplate({ to: phone, code });
  if (!sent.ok) {
    // الكود مالوش لازمة لو مابعتش: بنمسح السجل عشان مايفضلش سجل ميت،
    // وبنسجّل الكود بس (كود الخطأ مش الكود نفسه).
    console.error(JSON.stringify({
      event: "account_otp",
      code: "SEND_FAILED",
      error: sent.error,
      metaCode: sent.metaCode ?? null,
      status: sent.status ?? null,
    }));
    return fail("send_failed", 502);
  }

  const counters = await recordSend({ phone, ip, now });
  console.error(JSON.stringify({
    event: "account_otp",
    code: "SENT",
    dailyCount: counters.dailyCount,
  }));

  // تنظيف opportunistic: دفعات محدودة، والفشل مش مؤثر.
  await deleteExpiredOtps(now).catch(() => 0);
  await deleteExpiredSessions(now).catch(() => 0);

  return NextResponse.json(
    { success: true, expiresInSeconds: Math.round(OTP_TTL_MS / 1000) },
    { status: 200, headers: HEADERS },
  );
}
