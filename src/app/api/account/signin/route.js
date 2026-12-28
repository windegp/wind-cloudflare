// POST /api/account/signin — بريد أو رقم + كلمة المرور.
//
// رد واحد للحساب غير الموجود وكلمة المرور الغلط (`invalid_credentials`)،
// والمقارنة ثابتة الزمن داخل `verifyPassword`.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { verifyCredentials } from "@/lib/accountCredentials";
import { writeSession } from "@/lib/otpStore";
import { newSessionId, sessionCookieHeader, SESSION_TTL_MS } from "@/lib/customerSession";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200, cookie) => NextResponse.json(body, { status, headers: cookie ? { ...HEADERS, "Set-Cookie": cookie } : HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  if (!isAccountOtpEnabled()) return reply({ success: false, error: "accounts_disabled" }, 503);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  const identifier = String(body?.identifier || "").trim();
  const password = typeof body?.password === "string" ? body.password : "";
  if (!identifier || !password) return reply({ success: false, error: "invalid_credentials" }, 400);

  const secret = process.env.ACCOUNT_SESSION_SECRET;
  let result;
  try {
    result = await verifyCredentials({ identifier, password });
  } catch (_) {
    return reply({ success: false, error: "signin_unavailable" }, 503);
  }
  if (!result.ok) return reply({ success: false, error: "invalid_credentials" }, 401);

  const now = Date.now();
  const sessionId = newSessionId();
  const stored = await writeSession(sessionId, {
    method: "password",
    accountId: result.account.accountId,
    email: result.account.email,
    phone: result.account.phone,
    createdAt: now, expiresAt: now + SESSION_TTL_MS, ip: getClientIP(request) || "",
  });
  const cookie = stored && secret ? await sessionCookieHeader({ sessionId, secret }) : null;
  if (!cookie) return reply({ success: false, error: "session_failed" }, 503);
  return reply({ success: true }, 200, cookie);
}
