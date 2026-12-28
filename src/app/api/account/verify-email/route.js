// GET /api/account/verify-email?token=… — تأكيد البريد من رابط الرسالة.
//
// بعد التأكيد: الحساب بقى مالك بريده، فسجل طلباته بيظهر (صفحة الحساب بتقرأ
// `emailVerifiedAt` من سجل الاعتماد). التحويل دائمًا لصفحة الحساب بنتيجة.

import { NextResponse } from "next/server";
import { readAccountToken, TOKEN_KINDS } from "@/lib/accountTokens";
import { markVerified } from "@/lib/accountCredentials";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const url = new URL(request.url);
  const token = await readAccountToken({ token: url.searchParams.get("token"), kind: TOKEN_KINDS.VERIFY_EMAIL });
  if (!token) return NextResponse.redirect(new URL("/account?verified=invalid", url.origin), 303);
  const done = await markVerified(token.accountId, "email").catch(() => false);
  return NextResponse.redirect(new URL(done ? "/account?verified=1" : "/account?verified=invalid", url.origin), 303);
}
