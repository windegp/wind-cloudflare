// ============================================
// 🙈 POST /api/account/orders/hide — إخفاء/إظهار طلب في قائمة العميل
// ============================================
//
// يحتاج جلسة حساب صالحة (كوكي موقّع + مستند جلسة). لا يقبل هاتفًا من الجسم:
// الهاتف يأتي من الجلسة وحدها، فلا يمكن إخفاء طلب حساب آخر بتمرير رقمه.
// والطلب نفسه لا يُمسّ: `setOrderHidden` يكتب مستند إخفاء + صف تدقيق في commit
// واحد، بعد التحقق من أن الطلب يخص هذا الهاتف فعلًا.

import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { setOrderHidden, OrderHideError } from "@/lib/accountOrderHides";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

async function sessionPhone(request) {
  if (!isAccountOtpEnabled()) return "";
  const parsed = await verifySessionToken({
    token: request.cookies?.get?.(SESSION_COOKIE)?.value,
    secret: process.env.ACCOUNT_SESSION_SECRET,
  });
  if (!parsed) return "";
  const record = await readSession(parsed.sessionId);
  if (!record || !sessionIsValid(record, Date.now())) return "";
  return String(record.data?.phone || "");
}

export async function POST(request) {
  const phone = await sessionPhone(request).catch(() => "");
  if (!phone) return NextResponse.json({ success: false, error: "UNAUTHORIZED" }, { status: 401, headers: HEADERS });

  let body = {};
  try { body = await request.json(); } catch (_) {
    return NextResponse.json({ success: false, error: "INVALID_JSON" }, { status: 400, headers: HEADERS });
  }
  const hidden = body?.hidden;
  if (typeof hidden !== "boolean") {
    return NextResponse.json({ success: false, error: "INVALID_HIDE_ACTION" }, { status: 400, headers: HEADERS });
  }

  try {
    const result = await setOrderHidden({
      phone,
      orderId: body?.orderId,
      hidden,
      actorType: "customer",
      reason: hidden ? "إخفاء من قائمة العميل" : "إظهار في قائمة العميل",
    });
    return NextResponse.json({ success: true, hidden: result.hidden, changed: result.changed }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof OrderHideError) {
      return NextResponse.json({ success: false, error: error.code, message: error.message }, { status: error.status, headers: HEADERS });
    }
    console.error(JSON.stringify({ event: "order_hide_failed", code: error?.code || "UNEXPECTED" }));
    return NextResponse.json({ success: false, error: "ORDER_HIDE_UNAVAILABLE" }, { status: 503, headers: HEADERS });
  }
}
