// ============================================
// 🙈 إخفاء/إظهار طلب من حساب العميل — على السيرفر
// ============================================
//
// POST /api/account/orders/hide   { orderId, hidden: true }
// POST /api/account/orders/hide   { hiddenRef, hidden: false }
//
// القواعد:
//   - جلسة مؤكدة فقط (هاتف OTP أو جوجل مربوط). بلا جلسة = 401.
//   - الملكية لازم تتحقق (Phone مطابق، أو accountGoogleSub مطابق) — بلا استثناء.
//   - **الإخفاء يحتاج تاريخ حساب متحقق**: لو `accountCreatedAt` غايب أو متعارض
//     أو تالف (missing/ambiguous/error)، أو الصف نفسه معتّم، بنرفض بـ409
//     `order_not_verifiable`. مفيش إخفاء على صف مش قادرين نثبت إنه بتاعه.
//   - الإظهار بيشتغل بالبصمة (`hiddenRef`) اللي القسم بيعرضها، والبحث جوّا
//     طلبات الجلسة المخفية وحدها — فمافيش معرّف مستند بيخرج للمتصفح.
//   - كتابة واحدة على مستند الطلب بشرط نسخة (version)، وبلا أي كتابة تانية.

import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { readAccountSession } from "@/lib/googleProfile";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { readAccountLink } from "@/lib/accountLink";
import {
  mapOrderRowForHide,
  readAccountCreatedAtDetailed,
  resolveAccountDateMs,
  resolveHiddenOrderRef,
} from "@/lib/accountOrders";
import { hideOrderFields, orderOwnedBy, unhideOrderFields } from "@/lib/orderHiding";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: HEADERS });

const DOC_ID = /^[A-Za-z0-9_.@+-]{1,200}$/;

/** هوية الجلسة: الرقم المؤكد، والـsub لو الجلسة جوجل (والرقم المربوط لو موجود). */
async function sessionIdentity(session) {
  if (!session) return null;
  if (session.method === "phone" && session.phone) {
    return { phone: String(session.phone), googleSub: "", source: "phone" };
  }
  if (session.method === "google" && session.googleSub) {
    const link = await readAccountLink({ googleSub: session.googleSub }).catch(() => null);
    const phone = link?.linked && link?.phone ? String(link.phone) : "";
    return { phone, googleSub: String(session.googleSub), source: "google" };
  }
  return null;
}

export async function POST(request) {
  if (!isSameOrigin(request)) return reply({ success: false, error: "forbidden" }, 403);
  const limited = await enforceRateLimit(request, "ACCOUNT_ORDER_HIDE");
  if (limited) return limited;

  const session = await readAccountSession(request);
  if (!session) return reply({ success: false, error: "signed_out" }, 401);
  const identity = await sessionIdentity(session);
  if (!identity) return reply({ success: false, error: "signed_out" }, 401);

  const body = await request.json().catch(() => ({}));
  const hidden = body?.hidden;
  if (typeof hidden !== "boolean") return reply({ success: false, error: "invalid_request" }, 400);

  // ── الإظهار: بالبصمة، جوّا طلبات الجلسة المخفية وحدها ─────────────────────
  if (hidden === false) {
    const found = await resolveHiddenOrderRef({
      ref: String(body?.hiddenRef || ""),
      phone: identity.phone,
      googleSub: identity.googleSub,
    });
    if (!found) return reply({ success: false, error: "not_found" }, 404);
    const row = found.row;
    if (!orderOwnedBy(row.data, identity)) return reply({ success: false, error: "forbidden" }, 403);
    try {
      await serverOrderStore.commit([{
        collection: "Orders", id: row.id, version: row.version, merge: true, data: unhideOrderFields(),
      }]);
    } catch (error) {
      const status = error?.code === "ORDER_WRITE_CONFLICT" ? 409 : 503;
      return reply({ success: false, error: error?.code === "ORDER_WRITE_CONFLICT" ? "conflict" : "write_failed" }, status);
    }
    return reply({ success: true, hidden: false });
  }

  // ── الإخفاء: يحتاج معرّف الطلب + ملكية + تاريخ حساب متحقق + صف غير معتّم ──
  const orderId = String(body?.orderId || "");
  if (!DOC_ID.test(orderId)) return reply({ success: false, error: "invalid_request" }, 400);
  // جلسة جوجل غير مربوطة: مفيش رقم ⇒ مفيش تاريخ حساب نتحقق منه. الرفض هنا
  // **قبل** قراءة مستند الطلب وقبل أي فحص ملكية: القراءة أولًا كانت بتفرّق بين
  // طلب يحمل `accountGoogleSub` بتاع الجلسة (403 forbidden) وطلب ما يحملهوش
  // (409)، فمجرّد الرد يكشف ملكية الطلب. دلوقتي الرد واحد قبل أي لمس للطلب.
  if (!identity.phone) return reply({ success: false, error: "order_not_verifiable" }, 409);
  const doc = await serverOrderStore.get("Orders", orderId).catch(() => null);
  if (!doc) return reply({ success: false, error: "not_found" }, 404);
  if (!orderOwnedBy(doc.data, identity)) return reply({ success: false, error: "forbidden" }, 403);

  const dateRead = await readAccountCreatedAtDetailed(identity.phone);
  // غياب/تعارض/فشل تاريخ الحساب = مفيش إثبات ملكية زمني ⇒ مفيش إخفاء.
  if (dateRead.state !== "ok") {
    return reply({ success: false, error: "order_not_verifiable" }, 409);
  }
  const accountMs = (await resolveAccountDateMs(identity.phone, { accountCreatedAt: dateRead.value })).ms;
  const row = await mapOrderRowForHide(doc, accountMs);
  // صف معتّم: مفيش إثبات إنه بتاعه، فالإخفاء عليه يبقى أوراكل (يشيل/يرجّع صف
  // من غير ما نعرف مين صاحبه).
  if (row.masked) return reply({ success: false, error: "order_not_verifiable" }, 409);

  try {
    await serverOrderStore.commit([{
      collection: "Orders", id: orderId, version: doc.version, merge: true,
      data: hideOrderFields({ source: identity.source }),
    }]);
  } catch (error) {
    const conflict = error?.code === "ORDER_WRITE_CONFLICT";
    return reply({ success: false, error: conflict ? "conflict" : "write_failed" }, conflict ? 409 : 503);
  }
  return reply({ success: true, hidden: true });
}
