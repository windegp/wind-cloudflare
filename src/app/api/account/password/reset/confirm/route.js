// POST /api/account/password/reset/confirm — تعيين كلمة مرور جديدة بالتوكن.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { passwordProblem } from "@/lib/accountPassword";
import { readAccountToken, TOKEN_KINDS } from "@/lib/accountTokens";
import { setPassword } from "@/lib/accountCredentials";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  if (!isAccountOtpEnabled()) return reply({ success: false, error: "accounts_disabled" }, 503);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  const problem = passwordProblem(body?.password);
  if (problem) return reply({ success: false, error: problem }, 400);

  const token = await readAccountToken({ token: body?.token, kind: TOKEN_KINDS.RESET_PASSWORD });
  if (!token) return reply({ success: false, error: "invalid_token" }, 400);

  const result = await setPassword(token.accountId, body.password).catch(() => ({ ok: false }));
  if (!result.ok) return reply({ success: false, error: "invalid_token" }, 400);
  return reply({ success: true });
}
