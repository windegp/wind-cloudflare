// بيانات عميل جوجل: قراءة للتعبئة التلقائية، وحفظ من فورم «بياناتي».
import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { cleanProfile, readAccountSession, readProfile, saveProfile } from "@/lib/googleProfile";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";
import { readAccountProfile, saveAccountProfile } from "@/lib/accountCredentials";

export const dynamic = "force-dynamic";
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });

export async function GET(request) {
  const session = await readAccountSession(request);
  if (!session) return reply({ success: true, signedIn: false });
  try {
    // حساب بكلمة مرور: الملف على سجل الحساب، مش على ملف الرقم/جوجل.
    if (session.method === "password") {
      const saved = await readAccountProfile({ accountId: session.accountId, phone: session.phone });
      return reply({ success: true, signedIn: true, profile: { ...cleanProfile(saved), phone: session.phone || saved.phone || "" } });
    }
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
  // رقم الفورم بييجي بأي شكل (‎+20 / 0020 / مسافات): نطبّعه قبل التحقق،
  // وحساب الرقم بياخد رقمه من الجلسة مش من الفورم.
  const typedPhone = normalizeEgyptMobile(body?.phone);
  const fields = cleanProfile(session.method === "phone"
    ? { ...body, phone: session.phone }
    : { ...body, phone: typedPhone || body?.phone });
  if (!fields) return reply({ success: false, error: "invalid_fields" }, 400);
  try {
    // حساب بكلمة مرور: الملف على سجل الحساب، مش على ملف الرقم/جوجل.
    if (session.method === "password") {
      await saveAccountProfile({ accountId: session.accountId, phone: session.phone, fields });
      return reply({ success: true });
    }
    await saveProfile(session, fields);
    return reply({ success: true });
  } catch (error) {
    // فشل قراءة الربط ≠ فشل حفظ عادي: نقول للعميل إن الحالة مجهولة، ومحفوظش شيء.
    if (error?.code === "link_unavailable") return reply({ success: false, error: "link_unavailable" }, 503);
    return reply({ success: false, error: "not_saved" }, 503);
  }
}
