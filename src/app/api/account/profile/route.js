// بيانات عميل جوجل: قراءة للتعبئة التلقائية، وحفظ من فورم «بياناتي».
import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { cleanProfile, readAccountSession, readProfile, saveProfile } from "@/lib/googleProfile";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";
import { readAccountProfile, saveAccountProfile } from "@/lib/accountCredentials";
import { cleanMarketing, readProfileExtras, saveProfileExtras } from "@/lib/accountProfileExtras";
import { cleanAddressList, mergeDefaultAddressIntoProfile } from "@/lib/accountAddresses";
import { readEmailSession } from "@/lib/accountEmailChange";

export const dynamic = "force-dynamic";
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });

export async function GET(request) {
  // جلسة «email» (دخول الكود) مش معروفة لـreadAccountSession، فبنقرأها من
  // مسارها. قبل كده كان الطلب بيرجع 401 وكل حفظ في شاشة الملف بيفشل.
  const session = (await readAccountSession(request)) || (await readEmailSession(request));
  if (!session) return reply({ success: true, signedIn: false });
  try {
    // حساب بكلمة مرور: الملف على سجل الحساب، مش على ملف الرقم/جوجل.
    const extras = await readProfileExtras(session);
    if (session.method === "email") {
      const saved = await readAccountProfile({ accountId: session.email });
      return reply({ success: true, signedIn: true, profile: { ...cleanProfile(saved), email: session.email }, ...extras });
    }
    if (session.method === "password") {
      const saved = await readAccountProfile({ accountId: session.accountId, phone: session.phone });
      return reply({ success: true, signedIn: true, profile: { ...cleanProfile(saved), phone: session.phone || saved.phone || "" }, ...extras });
    }
    return reply({ success: true, signedIn: true, profile: await readProfile(session), ...extras });
  } catch (error) {
    if (error?.code === "link_unavailable") return reply({ success: false, error: "link_unavailable" }, 503);
    return reply({ success: false, error: "profile_unavailable" }, 503);
  }
}

export async function PUT(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_OTP_VERIFY");
  if (limited) return limited;
  const session = (await readAccountSession(request)) || (await readEmailSession(request));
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
  // الإضافات (العناوين وتفضيلات التسويق) بتتحفظ في مخزنها المستقل، وبتتكتب
  // **قبل** الملف: العنوان الافتراضي بينعكس على حقول الملف (مرآة)، فلو
  // الإضافات فشلت ما ينفعش تكون المرآة اتحركت والعميل اتقاله العنوان ما اتحفظش.
  const hasAddresses = Array.isArray(body?.addresses);
  const nextAddresses = hasAddresses ? cleanAddressList(body.addresses) : null;
  const hasMarketing = body?.marketing !== undefined;
  // المرآة: الصف الافتراضي (isDefault، وإلا أول صف) بيتنسخ على حقول الملف في
  // نفس الكتابة، عشان الشيك آوت يلاقيه في القراءة الوحيدة اللي بيعملها.
  // القيم الفاضية ما بتكتبش فوق قيمة موجودة، ومسح الافتراضي بيسيب آخر قيمة.
  const fieldsToSave = nextAddresses
    ? cleanProfile(mergeDefaultAddressIntoProfile(fields, nextAddresses))
    : fields;
  if (!fieldsToSave) return reply({ success: false, error: "invalid_fields" }, 400);
  try {
    // 1) الإضافات أولًا. فشلها = مفيش أي كتابة على الملف، والرد 503.
    let extras = null;
    if (hasAddresses || hasMarketing) {
      const current = await readProfileExtras(session);
      extras = await saveProfileExtras(session, {
        addresses: nextAddresses || current.addresses,
        marketing: hasMarketing ? cleanMarketing(body.marketing) : current.marketing,
      });
      if (!extras.ok) return reply({ success: false, error: "not_saved" }, 503);
    }
    // 2) الملف بعد نجاح الإضافات، بمرآة العنوان الافتراضي.
    // حساب بكلمة مرور: الملف على سجل الحساب، مش على ملف الرقم/جوجل.
    if (session.method === "email") {
      // نفس مستند الملف اللي صفحة الحساب بتقرأه لجلسات البريد.
      await saveAccountProfile({ accountId: session.email, phone: session.phone || "", fields: fieldsToSave });
    } else if (session.method === "password") {
      await saveAccountProfile({ accountId: session.accountId, phone: session.phone, fields: fieldsToSave });
    } else {
      await saveProfile(session, fieldsToSave);
    }
    return reply({ success: true, ...(extras ? { addresses: extras.addresses, marketing: extras.marketing } : {}) });
  } catch (error) {
    // فشل قراءة الربط ≠ فشل حفظ عادي: نقول للعميل إن الحالة مجهولة، ومحفوظش شيء.
    if (error?.code === "link_unavailable") return reply({ success: false, error: "link_unavailable" }, 503);
    return reply({ success: false, error: "not_saved" }, 503);
  }
}
