// POST /api/account/password/change — تغيير كلمة المرور من داخل الحساب.
//
// محتاج جلسة حساب بكلمة مرور، وكلمة المرور الحالية (مش بس الجلسة) — عشان
// جهاز مفتوح ما يبقاش كفاية لتغيير الكلمة.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { readAccountSession } from "@/lib/googleProfile";
import { passwordProblem } from "@/lib/accountPassword";
import { setPassword, verifyCredentials } from "@/lib/accountCredentials";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200) => NextResponse.json({ ...body }, { status, headers: HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  const session = await readAccountSession(request);
  const accountId = session?.accountId || (session?.method === "password" ? session.email : "");
  if (!accountId) return reply({ success: false, error: "signed_out" }, 401);

  const body = await request.json().catch(() => ({}));
  const problem = passwordProblem(body?.newPassword);
  if (problem) return reply({ success: false, error: problem }, 400);

  const check = await verifyCredentials({ identifier: accountId, password: String(body?.currentPassword || "") }).catch(() => ({ ok: false }));
  if (!check.ok) return reply({ success: false, error: "invalid_credentials" }, 401);

  const result = await setPassword(accountId, body.newPassword).catch(() => ({ ok: false }));
  if (!result.ok) return reply({ success: false, error: "password_unavailable" }, 503);
  return reply({ success: true });
}
