// POST /api/account/password/reset — طلب رابط إعادة التعيين.
//
// الرد واحد دايمًا (`success:true`) سواء البريد عنده حساب أو لأ: مفيش تسريب
// لوجود الحساب. الإرسال بيحصل لو الحساب موجود، وفشله ما بيغيّرش الرد.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { identityEmail } from "@/lib/accountIdentity";
import { readCredential } from "@/lib/accountCredentials";
import { createAccountToken, TOKEN_KINDS } from "@/lib/accountTokens";
import { sendResetEmail } from "@/lib/accountMail";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  if (!isAccountOtpEnabled()) return reply({ success: false, error: "accounts_disabled" }, 503);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  const email = identityEmail(body?.email);
  if (!email) return reply({ success: false, error: "invalid_email" }, 400);

  try {
    const record = await readCredential(email);
    if (record) {
      const token = await createAccountToken({ kind: TOKEN_KINDS.RESET_PASSWORD, accountId: email });
      if (token) await sendResetEmail({ to: email, token });
    }
  } catch (_) { /* نفس الرد: مفيش تسريب ولا تغيير */ }

  return reply({ success: true });
}
