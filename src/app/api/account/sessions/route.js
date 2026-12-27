// ============================================
// 🚪 إبطال كل جلسات الحساب
// ============================================
//
// DELETE /api/account/sessions
//
//   - same-origin + جلسة **صالحة** (الكوكي الموقّع + مستند الجلسة غير منتهٍ
//     + إصدارها مطابق). الجلسة الملغية بترجع 200 بلا إبطال إضافي.
//   - بيزوّد إصدار هوية الجلسة وهوية الربط في commit واحد مع precondition
//     النسخة: إما الاتنين أو ولا واحد. لو فشل، الكوكي **مش** بيتمسح، والرد 503.
//   - الجلسة الحالية بتنتهي برضه: الكوكي بيتمسح في نفس الرد الناجح.
//   - مفيش حذف لمستندات الجلسات (بتنتهي صلاحيتها وبيشيلها التنظيف الموجود).

import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { readSession } from "@/lib/otpStore";
import { revokeSessions } from "@/lib/sessionEpoch";
import { readSessionFromRequest, sessionIsValid, clearSessionCookieHeader } from "@/lib/customerSession";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };

function reply(body, status, cookie) {
  return NextResponse.json(body, {
    status,
    headers: cookie ? { ...HEADERS, "Set-Cookie": cookie } : HEADERS,
  });
}

export async function DELETE(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);

  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = await readSessionFromRequest(request, secret);
  const record = token ? await readSession(token.sessionId) : null;
  // جلسة غير موجودة/ملغية/منتهية: نمسح الكوكي ونقول مسجّل خروج — مفيش ما نبطله.
  if (!record || !sessionIsValid(record, Date.now())) {
    return reply({ success: true, revoked: 0 }, 200, clearSessionCookieHeader());
  }

  try {
    const epochs = await revokeSessions(record);
    return reply({ success: true, revoked: epochs.length, epochs }, 200, clearSessionCookieHeader());
  } catch (error) {
    console.error(JSON.stringify({
      event: "account_sessions",
      code: error?.code || "REVOKE_FAILED",
      ip: getClientIP(request) || null,
    }));
    return reply({ success: false, error: "revoke_failed" }, 503);
  }
}
