import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { firestoreAdminGet } from "@/lib/firestoreAdmin";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

// هل الاشتراك المحفوظ على هذا الجهاز ما زال موجوداً؟ لو حذفه الأدمن
// نهائياً ترجع النافذة/اللعبة للعميل كأنه جديد. البريد يأتي من علامة
// جهازه نفسه، والرد نعم/لا فقط.
export async function POST(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: HEADERS });
  }
  const limited = await enforceRateLimit(request, "SUBSCRIBER_STATUS");
  if (limited) return limited;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: HEADERS });
  }
  const email = String(body?.email || "").toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
    return NextResponse.json({ ok: false }, { status: 400, headers: HEADERS });
  }
  try {
    const doc = await firestoreAdminGet("Subscribers", email);
    return NextResponse.json({ ok: true, subscribed: Boolean(doc) }, { headers: HEADERS });
  } catch (error) {
    console.error("[subscriber-game] status failed:", error?.message);
    return NextResponse.json({ ok: false }, { status: 502, headers: HEADERS });
  }
}
