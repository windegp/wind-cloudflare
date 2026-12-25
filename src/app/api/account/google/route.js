// POST { credential }: دخول مستقل بجوجل، بلا رقم ولا كود واتساب.
// الجلسة بلا phone عمدًا، فلا تقرأ طلبات أي رقم.
import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { getClientIP } from "@/lib/rateLimit";
import { verifyGoogleIdToken } from "@/lib/googleIdToken";
import { writeSession } from "@/lib/otpStore";
import { ensureGoogleCustomer, readAccountSession } from "@/lib/googleProfile";
import { linkAccounts, LINK_ERROR } from "@/lib/accountLink";
import { newSessionId, sessionCookieHeader, SESSION_TTL_MS } from "@/lib/customerSession";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200, cookie) => NextResponse.json(body, {
  status, headers: cookie ? { ...HEADERS, "Set-Cookie": cookie } : HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;

  const secret = process.env.ACCOUNT_SESSION_SECRET;
  if (!secret) return reply({ success: false, error: "session_not_configured" }, 503);
  const body = await request.json().catch(() => ({}));
  const profile = await verifyGoogleIdToken(body?.credential);
  if (!profile) return reply({ success: false, error: "google_failed" }, 401);

  try {
    const now = Date.now();
    // جلسة رقم مؤكدة قائمة: هذا دخول بقصد الربط، فيُربط الحسابان قبل تسليم
    // جلسة جوجل. رفض الربط (رقم مرتبط بحساب آخر) يوقف الدخول، فلا جلسة بلا ربط.
    const existing = await readAccountSession(request);
    if (existing?.method === "phone" && existing.phone) {
      const link = await linkAccounts({ googleSub: profile.sub, phone: existing.phone, now });
      if (!link.ok) {
        const taken = link.error === LINK_ERROR.PHONE_TAKEN || link.error === LINK_ERROR.GOOGLE_TAKEN;
        console.error(JSON.stringify({ event: "account_link", code: "LINK_REJECTED", reason: link.error }));
        return reply({ success: false, error: taken ? "phone_linked_elsewhere" : "link_failed" }, 409);
      }
      console.error(JSON.stringify({ event: "account_link", code: "LINKED", via: "google", replay: link.replay }));
    }
    const sessionId = newSessionId();
    const stored = await writeSession(sessionId, {
      method: "google", googleSub: profile.sub, email: profile.email, name: profile.name,
      createdAt: now, expiresAt: now + SESSION_TTL_MS, ip: getClientIP(request) || "" });
    const cookie = stored && await sessionCookieHeader({ sessionId, secret });
    if (!cookie) return reply({ success: false, error: "session_failed" }, 503);
    // يظهر في الأدمن من أول دخول. فشل الإنشاء لا يمنع الدخول.
    try { await ensureGoogleCustomer(profile); }
    catch (_) { console.error(JSON.stringify({ event: "account_google", code: "CUSTOMER_NOT_SAVED" })); }
    return reply({ success: true }, 200, cookie);
  } catch {
    return reply({ success: false, error: "google_failed" }, 503);
  }
}
