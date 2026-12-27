// ============================================
// 👤 /account — صفحة الحساب (المرحلة الأولى)
// ============================================
//
// مكوّن خادم: يقرأ كوكي الجلسة ويتحقق منها ويحوّل إلى /account/login قبل رسم
// أي شيء، فلا وميض ولا اعتماد على حالة المتصفح.
//
// المرحلة الأولى: قراءة فقط. لا مجموعات جديدة، لا كتابة، ولا اعتماد على
// قواعد Firestore (كل القراءة عبر Service Account).
//
// الطلبات مقيّدة بتاريخ إنشاء الحساب — التفصيل في src/lib/accountOrders.js.

import GoogleAccount from "./GoogleAccount";
import { listGoogleOrders, readProfile } from "@/lib/googleProfile";
import { Fragment } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { ACCOUNT_ORDERS_LIST_MAX, listAccountOrders, listAllAccountOrders, listHiddenOrders, readAccountCreatedAtDetailed, resolveAccountDateMs, subOrderDocs, subOrderRows, mergeOrderRows } from "@/lib/accountOrders";
import { readAccountLink } from "@/lib/accountLink";
import LogoutButton from "@/components/account/LogoutButton";
import HideOrderButton from "./HideOrderButton";
import RevokeAllSessionsButton from "./RevokeAllSessionsButton";
import OrderDetails from "@/app/account/OrderDetails";
import { formatDate, maskPhone } from "@/app/account/accountFormat";

export const dynamic = "force-dynamic";

async function readAccountSession() {
  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const parsed = await verifySessionToken({ token, secret });
  if (!parsed) return null;
  const record = await readSession(parsed.sessionId);
  if (!record || !sessionIsValid(record, Date.now())) return null;
  // مفتاح أكواد واتساب يخص جلسات الرقم فقط؛ دخول جوجل مستقل عنه.
  if (!record.data?.googleSub && !isAccountOtpEnabled()) return null;
  return record;
}

// المؤشّر يُنقل في الرابط بترميز base64url، فلا يظهر معرّف طلب في العنوان
// ولا يمكن للعميل تزوير قيمة تُقرأ كسطر آخر.
function decodeCursor(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (parsed && typeof parsed.value === "string" && typeof parsed.id === "string") return parsed;
  } catch (_) { /* مؤشّر تالف = الصفحة الأولى، لا خطأ */ }
  return null;
}

function encodeCursor(cursor) {
  if (!cursor) return "";
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export default async function AccountPage({ searchParams }) {
  const session = await readAccountSession();
  if (!session) redirect("/account/login");

  // حساب جوجل: لا تُقرأ أي طلبات برقم إلا بعد ربط رقم مؤكد بكود واتساب.
  if (session.data?.googleSub) {
    const account = { method: "google", sub: session.data.googleSub, email: session.data.email };
    let profile = {};
    let orders = [];
    let phoneOrders = [];
    let link = { linked: false, phoneMasked: "" };
    let hiddenOrders = [];
    // حالة تاريخ حساب الهاتف: غيابه/فساده/تعارضه ⇒ تعتيم كامل ورسالة للمستخدم.
    let accountDateState = "ok";
    try {
      profile = await readProfile(account);
      const identity = await readAccountLink({ googleSub: account.sub });
      if (identity.linked && identity.phone) {
        // الرقم الكامل لا يخرج للمتصفح: العرض مُقنَّع، والقراءة بالسيرفر.
        link = { linked: true, phoneMasked: maskPhone(identity.phone) };
        // تاريخ حساب الهاتف هو أساس التعتيم بعد الربط — يُقرأ من نفس مصدر
        // صفحة الهاتف (المخزَّن)، مش بلا وسيط (كان بيرجع دائمًا null ⇒ تعتيم
        // كامل لكل صف).
        const dateRead = await readAccountCreatedAtDetailed(identity.phone);
        const accountDate = await resolveAccountDateMs(identity.phone, { accountCreatedAt: dateRead.value });
        accountDateState = dateRead.state || "missing";
        // طلبات جوجل بعد الربط بنفس قواعد العرض — لا قراءة خام: الأقدم من
        // إنشاء حساب الهاتف يظهر معتّمًا (تاريخ وإجمالي، بلا رقم/حالة/منتجات).
        orders = await subOrderDocs(account.sub, { accountDateMs: accountDate.ms });
        // طلبات الرقم المؤكد تبقى تحت قواعد الإخفاء نفسها (accountOrders)،
        // وكل الصفحات لا الأولى وحدها: صفحة جوجل بتعرض قائمة واحدة.
        const page = await listAllAccountOrders({
          phone: identity.phone, accountDateMs: accountDate.ms, max: ACCOUNT_ORDERS_LIST_MAX,
        });
        phoneOrders = mergeOrderRows(orders, page.orders).slice(orders.length);
        hiddenOrders = await listHiddenOrders({ phone: identity.phone, googleSub: account.sub }).catch(() => []);
      } else if (identity.status === "unavailable") {
        // قراءة الربط فشلت: ممنوع نرجّع لقراءة خام (ممكن يكون الحساب مربوط
        // فعلًا فنكشف طلباته)، وممنوع نقول «غير مربوط» — الحالة مجهولة.
        orders = [];
        link = { linked: false, phoneMasked: "", unavailable: true };
      } else {
        // قبل الربط فعلًا: سلوك main كما هو (قراءة خام، بلا قواعد الإخفاء).
        orders = await listGoogleOrders(account.sub);
      }
    } catch (error) {
      // `readProfile` نفسها بتقرأ الربط وترمي `link_unavailable` لما تفشل —
      // والحالة دي مجهولة، مش «غير مربوط»: لا قراءة خام ولا بدء ربط.
      if (error?.code === "link_unavailable") {
        orders = [];
        link = { linked: false, phoneMasked: "", unavailable: true };
      }
      /* تعذّر القراءة: نعرض الحساب بدونها */
    }
    return (
      <main className="mx-auto w-full max-w-md px-4 py-8 text-[#1F2937]" dir="rtl">
        <GoogleAccount initial={profile} email={account.email} fallbackName={session.data.name}
          orders={orders} phoneOrders={phoneOrders} hiddenOrders={hiddenOrders} link={link} accountDateState={accountDateState}
          logout={<LogoutButton />} />
      </main>
    );
  }

  const phone = String(session.data?.phone || "");
  let profile = {};
  // `readProfile` بترمي `link_unavailable` لما تفشل قراءة الربط: الحالة تبقى
  // مجهولة على الصفحة، مش «غير مربوط».
  let profileLinkUnavailable = false;
  try { profile = await readProfile({ method: "phone", phone }); }
  catch (error) { if (error?.code === "link_unavailable") profileLinkUnavailable = true; }
  const params = (await searchParams) || {};
  const cursor = decodeCursor(params.cursor);
  // صفحة الحساب لا تسقط بسبب قراءة: أي فشل في القائمة يُعرض كتنبيه، لا كخطأ ٥٠٠.
  const rawPhone = String(session.data?.phone || "");
  let accountCreatedAt = null;
  let orders = [];
  let nextCursor = null;
  let ordersError = "";
  // «عضو منذ»: تاريخ الحساب إن وُجد، وإلا أقدم طلب — قراءة واحدة إضافية،
  // ولا تُطلب إطلاقًا إن كان التاريخ موجودًا.
  let memberSinceMs = null;
  let accountDateState = "ok";
  // تاريخ التعتيم يُحسب مرة واحدة، ويُحفظ خارج بلوك `try` عشان يُستخدم في قسم
  // الربط كذلك: `const` جوّا `try` مقيّد بالبلوك، فاستخدامه بعده كان بيرمي
  // `ReferenceError` بيتلقط في صمت ⇒ قسم «طلبات حساب Google المرتبط» ما كانش
  // يظهر أبدًا في فرع الهاتف.
  let accountDateMs = null;
  try {
    const dateRead = await readAccountCreatedAtDetailed(phone);
    accountCreatedAt = dateRead.value;
    accountDateState = dateRead.state || "missing";
    // المصدر واحد للعرض والتعتيم: التاريخ المخزَّن فقط — بلا بديل من الطلبات وبلا كتابة.
    const accountDate = await resolveAccountDateMs(phone, { accountCreatedAt });
    memberSinceMs = accountDate.ms;
    accountDateMs = accountDate.ms;
    // أثر تشخيصي واحد بديل عن مسار /api/account/diagnose المحذوف: من أين جاء
    // تاريخ الحساب. مطفأ افتراضيًا (المتغيّر غير مضبوط = لا سجل)، فلا ضجيج ولا
    // بيانات عميل في السجل — المصدر فقط.
    if (process.env.ACCOUNT_DIAGNOSTICS_ENABLED === "true") {
      console.error(JSON.stringify({ event: "account_date_source", source: accountDate.source }));
    }
    const page = await listAccountOrders({ phone, rawPhone, accountCreatedAt, accountDateMs, cursor });
    orders = page.orders;
    nextCursor = page.nextCursor;
    ordersError = page.error || "";
  } catch (error) {
    // لا ينبغي أن يصل إلى هنا (الدالة لا ترمي)، لكن الصفحة لا تسقط في كل حال.
    ordersError = error?.code || "UNEXPECTED";
  }
  // الرسالة تُعرض فقط عندما لا توجد قائمة: إن نجح الاحتياطي، القائمة أولى.
  const showReadError = Boolean(ordersError) && orders.length === 0;
  if (ordersError) console.error(JSON.stringify({ event: "ACCOUNT_ORDERS_READ_ERROR", code: ordersError }));

  // الربط: طلبات حساب جوجل المرتبط تُضاف بلا تكرار — نفس المستند قد يحمل
  // الـsub والرقم معًا. تعتيم طلبات الرقم لا يتغير.
  let link = { linked: false, phoneMasked: "" };
  let linkedOrders = [];
  let linkedGoogleSub = "";
  try {
    const identity = await readAccountLink({ phone });
    if (profileLinkUnavailable || identity.status === "unavailable") {
      // الحالة مجهولة: تظهر «تعذّر التحقق»، ومش «غير مربوط».
      link = { linked: false, phoneMasked: "", unavailable: true };
    } else if (identity.googleSub) {
      link = { linked: true, phoneMasked: maskPhone(phone) };
      linkedGoogleSub = String(identity.googleSub || "");
      const seen = new Set(orders.map((order) => order.id));
      // نفس قاعدة restrict: أي طلب أقدم من إنشاء الحساب لا يظهر بعد الربط.
      linkedOrders = (await subOrderRows(identity.googleSub, { accountDateMs }))
        .filter((order) => !seen.has(order.id));
    }
  } catch (_) { /* تعذّر قراءة الربط: تبقى الصفحة كما هي */ }

  // الطلبات المخفية: بصمات فقط (بلا معرّف مستند) عشان زر الإظهار.
  let hiddenOrders = [];
  try {
    hiddenOrders = await listHiddenOrders({ phone, rawPhone, googleSub: linkedGoogleSub });
  } catch (_) { hiddenOrders = []; }

  return (
    <main className="mx-auto w-full max-w-md px-4 py-8 text-[#1F2937]" dir="rtl">
      <h1 className="sr-only">حسابي</h1>
      {/* الرقم لا يُرسل للمتصفح كاملًا. */}
      <GoogleAccount byPhone initial={{ ...profile, phone: maskPhone(phone) }} link={link} accountDateState={accountDateState} orders={orders} />

      <section className="mt-8">
        <h2 className="text-lg font-bold text-[#1A1A1A]">طلباتي</h2>
        {showReadError ? (
          <p className="mt-3 rounded-2xl border border-[#E8E4DF] bg-white p-6 text-center text-[14px] text-[#6B625B]">
            تعذر تحميل الطلبات الآن. حدّث الصفحة بعد قليل.
          </p>
        ) : orders.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-[#E8E4DF] p-6 text-center text-[14px] text-[#6B625B]">
            لا توجد طلبات مرتبطة بحسابك بعد.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[#F0ECE7] rounded-2xl border border-[#E8E4DF] bg-white">
            {orders.map((order) => (
              <Fragment key={order.id}>
                <OrderDetails order={order} />
                {!order.masked && (
                  <li className="px-3 pb-2 text-left">
                    <HideOrderButton orderId={order.id} />
                  </li>
                )}
              </Fragment>
            ))}
          </ul>
        )}
        {linkedOrders.length ? (
          <>
            <h3 className="mt-6 text-[15px] font-bold text-[#1A1A1A]">طلبات حساب Google المرتبط</h3>
            <ul className="mt-3 divide-y divide-[#F0ECE7] rounded-2xl border border-[#E8E4DF] bg-white">
              {linkedOrders.map((order) => (
                <Fragment key={order.id}>
                  <OrderDetails order={order} />
                  {!order.masked && (
                    <li className="px-3 pb-2 text-left">
                      <HideOrderButton orderId={order.id} />
                    </li>
                  )}
                </Fragment>
              ))}
            </ul>
          </>
        ) : null}
        {hiddenOrders.length > 0 && (
          <details className="mt-6 rounded-2xl border border-[#E8E4DF] bg-white">
            <summary className="cursor-pointer px-4 py-3 text-[14px] font-bold text-[#1A1A1A]">
              الطلبات المخفية ({hiddenOrders.length})
            </summary>
            <ul className="divide-y divide-[#F0ECE7]">
              {hiddenOrders.map((row) => (
                <li key={row.ref} className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-[#545454]">
                  <span>{row.createdAtLabel || "—"} · {row.total} ج.م</span>
                  <HideOrderButton hiddenRef={row.ref} hidden={false} />
                </li>
              ))}
            </ul>
          </details>
        )}
        {nextCursor ? (
          <div className="mt-4 text-center">
            <a
              href={`/account?cursor=${encodeCursor(nextCursor)}`}
              className="inline-block rounded-xl border border-[#E8E4DF] bg-white px-5 py-2 text-[13px] font-semibold text-[#1A1A1A] hover:bg-[#FAF9F6]"
            >
              عرض المزيد من الطلبات
            </a>
          </div>
        ) : null}
      </section>

      <section className="mt-6 rounded-2xl border border-[#E5E7EB] bg-white p-4">
        <dl className="grid gap-3 text-[14px] sm:grid-cols-2">
          <div>
            <dt className="text-[#8A8078]">رقم الهاتف</dt>
            <dd className="mt-1 font-semibold text-[#1A1A1A]" dir="ltr">{maskPhone(phone)}</dd>
          </div>
          <div>
            <dt className="text-[#8A8078]">عضو منذ</dt>
            <dd className="mt-1 font-semibold text-[#1A1A1A]">{formatDate(memberSinceMs) || "—"}</dd>
          </div>
        </dl>
        <div className="mt-5">
          <LogoutButton />
          <RevokeAllSessionsButton />
        </div>
      </section>
    </main>
  );
}
