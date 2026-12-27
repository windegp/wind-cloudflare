// بيانات عميل جوجل: قراءة للتعبئة التلقائية، وحفظ من فورم «بياناتي».
import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { cleanProfile, readAccountSession, readProfile, saveProfile } from "@/lib/googleProfile";

export const dynamic = "force-dynamic";
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });

export async function GET(request) {
  const session = await readAccountSession(request);
  if (!session) return reply({ success: true, signedIn: false });
  try {
    return reply({ success: true, signedIn: true, profile: await readProfile(session) });
  } catch (error) {
    if (error?.code === "link_unavailable") return reply({ success: false, error: "link_unavailable" }, 503);
    return reply({ success: false, error: "profile_unavailable" }, 503);
  }
}

export async function PUT(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;
  const session = await readAccountSession(request);
  if (!session) return reply({ success: false, error: "signed_out" }, 401);
  const body = await request.json().catch(() => ({}));
  // حساب الرقم يرى رقمه مخفيًا؛ الرقم الحقيقي من الجلسة.
  const fields = cleanProfile(session.method === "phone" ? { ...body, phone: session.phone } : body);
  if (!fields) return reply({ success: false, error: "invalid_fields" }, 400);
  try {
    await saveProfile(session, fields);
    return reply({ success: true });
  } catch (error) {
    // فشل قراءة الربط ≠ فشل حفظ عادي: نقول للعميل إن الحالة مجهولة، ومحفوظش شيء.
    if (error?.code === "link_unavailable") return reply({ success: false, error: "link_unavailable" }, 503);
    return reply({ success: false, error: "not_saved" }, 503);
  }
}
