// ============================================
// 🔗 ربط حساب Google بحساب الرقم — بطلب صريح
// ============================================
//
// POST /api/account/link  { credential, confirm }
//
//   - يبدأ من جلسة **رقم مؤكدة** فقط: الرقم هو مرساة الحساب، وإثبات ملكية
//     حساب جوجل بيجي من التوكن الموقّع من جوجل.
//   - `confirm` غير `true` = **مراجعة فقط**: بيرجع عدد الطلبات في كل حساب
//     والإجمالي بعد إزالة التكرار، وبلا أي كتابة.
//   - `confirm: true` = الربط الفعلي (نفس `linkAccounts`: commit واحد بشرطين
//     نسخة، ورفض الربط الثاني) — بشرط أن الأرقام ما اتغيرتش: التأكيد بيحمل
//     `expected` (بصمة المراجعة)، ولو الأرقام اتغيرت بنرجّع مراجعة جديدة
//     بلا أي كتابة بدل ما ننفّذ على أرقام قديمة.
//   - مفيش ربط تلقائي: مساري الدخول (جوجل وOTP) ما بيربطوش.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { verifyGoogleIdToken } from "@/lib/googleIdToken";
import { readAccountSession } from "@/lib/googleProfile";
import { linkAccounts, linkReview, LINK_ERROR } from "@/lib/accountLink";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: HEADERS });

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_LINK");
  if (limited) return limited;

  const session = await readAccountSession(request);
  if (!session) return reply({ success: false, error: "signed_out" }, 401);
  // الربط يبدأ من حساب الرقم: من جلسة جوجل لازم يدخل بالرقم الأول.
  if (session.method !== "phone" || !session.phone) {
    return reply({ success: false, error: "link_from_phone_required" }, 409);
  }

  const body = await request.json().catch(() => ({}));
  const profile = await verifyGoogleIdToken(body?.credential);
  if (!profile) return reply({ success: false, error: "google_failed" }, 401);

  const review = await linkReview({ phone: session.phone, googleSub: profile.sub });
  if (!review.ok) {
    // فشل قراءة الطلبات = 503 (مشكلة قراءة، مش طلب غلط)، وبلا أي كتابة.
    const status = review.error === LINK_ERROR.ORDERS_UNAVAILABLE ? 503 : 400;
    return reply({ success: false, error: review.error || LINK_ERROR.INVALID }, status);
  }

  if (body?.confirm !== true) {
    return reply({ success: true, review: review.review, email: profile.email || "" });
  }

  // بصمة المراجعة اللي شافها العميل: التأكيد لازم يحملها، ولو مختلفة (طلب جديد
  // دخل، أو حاجة خرجت من النافذة) نرجّع الأرقام الجديدة ونطلب تأكيدًا جديدًا.
  const expected = String(body?.expected || "");
  if (!expected || expected !== review.review.fingerprint) {
    console.error(JSON.stringify({ event: "account_link", code: "REVIEW_CHANGED" }));
    return reply({ success: false, error: LINK_ERROR.REVIEW_CHANGED, review: review.review }, 409);
  }

  const link = await linkAccounts({ googleSub: profile.sub, phone: session.phone });
  if (!link.ok) {
    console.error(JSON.stringify({ event: "account_link", code: "LINK_REJECTED", reason: link.error }));
    const status = link.error === LINK_ERROR.INVALID ? 400 : 409;
    return reply({ success: false, error: link.error || LINK_ERROR.CONFLICT }, status);
  }
  return reply({ success: true, linked: true, review: review.review });
}
