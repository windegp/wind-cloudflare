// ============================================
// 👤 الجلسة الحالية / تسجيل الخروج
// ============================================
//
// GET    /api/account  → { signedIn, phone (مخفي), createdAt }
// DELETE /api/account  → يمسح الجلسة والكوكي

import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/apiGuards";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import {
  readSessionFromRequest,
  clearSessionCookieHeader,
  sessionIsValid,
} from "@/lib/customerSession";
import { readSession, deleteSession } from "@/lib/otpStore";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

/** إخفاء كل الأرقام ما عدا آخر 3. */
function maskPhone(phone) {
  const digits = String(phone || "");
  if (digits.length < 4) return "";
  return `${"•".repeat(digits.length - 3)}${digits.slice(-3)}`;
}

export async function GET(request) {
  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = await readSessionFromRequest(request, secret);
  if (!token) return NextResponse.json({ success: true, signedIn: false }, { headers: HEADERS });

  const session = await readSession(token.sessionId);
  const now = Date.now();
  if (!session || !sessionIsValid(session, now)) {
    return NextResponse.json(
      { success: true, signedIn: false },
      { headers: { ...HEADERS, "Set-Cookie": clearSessionCookieHeader() } },
    );
  }
  if (session.data?.googleSub) {
    return NextResponse.json(
      { success: true, signedIn: true, method: "google", name: session.data.name, email: session.data.email },
      { headers: HEADERS },
    );
  }
  if (!isAccountOtpEnabled()) {
    return NextResponse.json({ success: true, signedIn: false }, { headers: HEADERS });
  }
  return NextResponse.json(
    {
      success: true,
      signedIn: true,
      phone: maskPhone(session.data?.phone),
      createdAt: session.data?.createdAt || null,
    },
    { headers: HEADERS },
  );
}

export async function DELETE(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ success: false, error: "forbidden" }, { status: 403, headers: HEADERS });
  }
  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = await readSessionFromRequest(request, secret);
  if (token) await deleteSession(token.sessionId).catch(() => {});
  return NextResponse.json(
    { success: true },
    { headers: { ...HEADERS, "Set-Cookie": clearSessionCookieHeader() } },
  );
}
