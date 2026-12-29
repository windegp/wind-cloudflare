// POST /api/account/signup — إنشاء حساب بكلمة مرور، بلا كود واتساب.
//
// التسجيل نفسه عمره ما بيتوقف على تحقق: الحساب بيتعمل والجلسة بتفتح. اللي
// بيتوقف على التحقق هو **سجل الطلبات** (بريد مؤكَّد أو رقم متحقق) — التفصيل في
// src/app/account/page.js.
//
// بريد عنده حساب بالفعل ⇒ 409 `email_registered` مع إتاحة إعادة التعيين،
// ومن غير أي كتابة.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { identityEmail } from "@/lib/accountIdentity";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";
import { passwordProblem } from "@/lib/accountPassword";
import { createAccount, saveAccountProfile } from "@/lib/accountCredentials";
import { createAccountToken, TOKEN_KINDS } from "@/lib/accountTokens";
import { sendVerificationEmail } from "@/lib/accountMail";
import { writeSession } from "@/lib/otpStore";
import { newSessionId, sessionCookieHeader, SESSION_TTL_MS } from "@/lib/customerSession";
import { cleanProfile } from "@/lib/googleProfile";
import { registerNewCustomer } from "@/lib/newCustomerRegistration";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200, cookie) => NextResponse.json(body, { status, headers: cookie ? { ...HEADERS, "Set-Cookie": cookie } : HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  if (!isAccountOtpEnabled()) return reply({ success: false, error: "accounts_disabled" }, 503);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  const email = identityEmail(body?.email);
  if (!email) return reply({ success: false, error: "invalid_email" }, 400);
  const phone = normalizeEgyptMobile(body?.phone);
  if (body?.phone && !phone) return reply({ success: false, error: "invalid_phone" }, 400);
  const problem = passwordProblem(body?.password);
  if (problem) return reply({ success: false, error: problem }, 400);

  let created;
  try {
    created = await createAccount({ email, phone, password: body.password });
  } catch (_) {
    return reply({ success: false, error: "signup_unavailable" }, 503);
  }
  if (!created.ok) {
    // بريد مسجّل: 409 + عرض إعادة تعيين كلمة المرور (مفيش كتابة ولا تسريب بيانات).
    if (created.error === "email_registered") return reply({ success: false, error: "email_registered", resetAvailable: true }, 409);
    if (created.error === "phone_registered") return reply({ success: false, error: "phone_registered" }, 409);
    return reply({ success: false, error: created.error || "invalid_request" }, 400);
  }

  // ملف الحساب من نفس الفورم (غير الفارغ فقط).
  let profileFields = null;
  try {
    profileFields = cleanProfile({ ...body, email, phone: phone || body?.phone });
    if (profileFields) await saveAccountProfile({ accountId: created.accountId, phone, fields: profileFields });
  } catch (_) { /* التسجيل تم؛ يقدر يكتب بياناته بعدين */ }

  // مستند العميل اللي قائمة الأدمن بتقرأه: نفس شكل الشيك أوت، بلا عدّادات،
  // وidempotent. فشله ما بيفشّلش التسجيل — لكن بيتسجّل عشان يبان.
  try {
    await registerNewCustomer({ email, phone, profile: profileFields || {}, source: body?.source || "password_signup" });
  } catch (error) {
    console.error(JSON.stringify({ event: "account_signup", code: "CUSTOMER_DOCUMENT_FAILED", detail: error?.code || "UNEXPECTED" }));
  }

  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const now = Date.now();
  const sessionId = newSessionId();
  const stored = await writeSession(sessionId, {
    method: "password", accountId: created.accountId, email, phone,
    createdAt: now, expiresAt: now + SESSION_TTL_MS, ip: getClientIP(request) || "",
  });
  const cookie = stored && secret ? await sessionCookieHeader({ sessionId, secret }) : null;
  if (!cookie) return reply({ success: false, error: "session_failed" }, 503);

  // رابط التأكيد على نفس مسار البريد المستخدم في المشروع (Resend).
  let verificationSent = false;
  try {
    const token = await createAccountToken({ kind: TOKEN_KINDS.VERIFY_EMAIL, accountId: created.accountId, secret, now });
    if (token) verificationSent = (await sendVerificationEmail({ to: email, token })).ok;
  } catch (_) { verificationSent = false; }

  return reply({ success: true, verificationSent }, 200, cookie);
}
