// ============================================
// 🧾 إنشاء الحساب — 4 حقول على مستند Customers
// ============================================
//
// POST /api/account/register  { email?, marketingOptIn? }
// لازم جلسة سارية (الكوكي). الهاتف بييجي من الجلسة مش من الطلب.
//
// البحث قبل الإنشاء: بالهاتف والإيميل مع بعض.
//   - مستند واحد  → الحقول بتتضاف عليه.
//   - أكتر من واحد → 409 needs_manual_merge (دمج إداري فقط، مفيش دمج ذاتي).
//   - مفيش         → مستند جديد بمفتاح الإيميل لو موجود، وإلا الهاتف.
// مفيش أي ربط طلبات في الشريحة دي.

import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/apiGuards";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { readSessionFromRequest, sessionIsValid } from "@/lib/customerSession";
import { readSession, touchSession } from "@/lib/otpStore";
import { SESSION_TTL_MS } from "@/lib/customerSession";
import { resolveAccountTarget, attachAccountFields, normalizeAccountPhone } from "@/lib/customerAccount";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error, status = 400) {
  return NextResponse.json({ success: false, error }, { status, headers: HEADERS });
}

export async function POST(request) {
  if (!isSameOrigin(request)) return fail("forbidden", 403);
  if (!isAccountOtpEnabled()) return fail("accounts_disabled", 503);

  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = await readSessionFromRequest(request, secret);
  if (!token) return fail("unauthorized", 401);

  const session = await readSession(token.sessionId);
  if (!session) return fail("unauthorized", 401);

  const now = Date.now();
  if (!sessionIsValid(session, now)) return fail("session_expired", 401);

  const phone = normalizeAccountPhone(session.data?.phone);
  if (!phone) return fail("invalid_phone", 400);

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const target = await resolveAccountTarget({ phone, email: body?.email });
  if (target.status === "invalid") return fail("invalid_target", 400);
  if (target.status === "ambiguous") {
    // دمج إداري فقط. مفيش دمج ذاتي ومفيش إنشاء مستند تالت.
    return NextResponse.json(
      { success: false, error: "needs_manual_merge" },
      { status: 409, headers: HEADERS },
    );
  }

  await attachAccountFields({
    id: target.id,
    phone,
    marketingOptIn: body?.marketingOptIn,
    now,
  });

  await touchSession(token.sessionId, now + SESSION_TTL_MS).catch(() => false);

  console.error(JSON.stringify({
    event: "account_register",
    code: "ACCOUNT_READY",
    status: target.status,
    marketingOptIn: body?.marketingOptIn?.accepted === true,
  }));

  return NextResponse.json(
    { success: true, status: target.status },
    { status: 200, headers: HEADERS },
  );
}
