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

import ProfileForm from "./ProfileForm";
import { listGoogleOrders, readProfile } from "@/lib/googleProfile";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { listAccountOrders, readAccountCreatedAtDetailed, resolveAccountDateMs } from "@/lib/accountOrders";
import LogoutButton from "@/components/account/LogoutButton";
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

  // حساب جوجل: بلا رقم، فلا تُقرأ أي طلبات برقم (استعلام برقم فارغ خطر).
  if (session.data?.googleSub) {
    const account = { sub: session.data.googleSub, email: session.data.email };
    let profile = {};
    let orders = [];
    try {
      profile = await readProfile(account);
      orders = await listGoogleOrders(account.sub);
    } catch (_) { /* تعذّر القراءة: نعرض الحساب بدونها */ }
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-10" dir="rtl">
        <h1 className="text-2xl font-bold text-[#1A1A1A]">حسابي</h1>
        <section className="mt-6 rounded-2xl border border-[#E8E4DF] bg-white p-5">
          <p className="font-semibold text-[#1A1A1A]">{session.data.name}</p>
          <p className="mt-1 text-[14px] text-[#6B625B]" dir="ltr">{session.data.email}</p>
          <div className="mt-5"><LogoutButton /></div>
        </section>
        <section className="mt-6 rounded-2xl border border-[#E8E4DF] bg-white p-5">
          <h2 className="font-semibold text-[#1A1A1A]">طلباتي</h2>
          {orders.length === 0 && (
            <p className="mt-2 text-[14px] text-[#6B625B]">لسه ما عندكش طلبات على الحساب. <a className="underline" href="/collections/shop-all">ابدأ التسوق</a></p>
          )}
          {orders.map(({ id, data }) => (
            <div key={id} className="mt-3 flex justify-between gap-3 border-b border-[#EEE] pb-3 text-[14px]">
              <span>طلب #{data["Order Number"] || id}<br /><span className="text-[12px] text-[#6B625B]" dir="ltr">{data["Created at"]}</span></span>
              <span className="font-bold">{data.Total} ج.م</span>
            </div>
          ))}
        </section>
        <ProfileForm initial={profile} />
      </main>
    );
  }

  const phone = String(session.data?.phone || "");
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
  try {
    const dateRead = await readAccountCreatedAtDetailed(phone);
    accountCreatedAt = dateRead.value;
    // المصدر واحد للعرض والتعتيم: المخزَّن، وإلا أقدم طلب — بلا كتابة.
    const accountDate = await resolveAccountDateMs(phone, { accountCreatedAt });
    memberSinceMs = accountDate.ms;
    // أثر تشخيصي واحد بديل عن مسار /api/account/diagnose المحذوف: من أين جاء
    // تاريخ الحساب. مطفأ افتراضيًا (المتغيّر غير مضبوط = لا سجل)، فلا ضجيج ولا
    // بيانات عميل في السجل — المصدر فقط.
    if (process.env.ACCOUNT_DIAGNOSTICS_ENABLED === "true") {
      console.error(JSON.stringify({ event: "account_date_source", source: accountDate.source }));
    }
    const page = await listAccountOrders({ phone, rawPhone, accountCreatedAt, accountDateMs: accountDate.ms, cursor });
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

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10" dir="rtl">
      <h1 className="text-2xl font-bold text-[#1A1A1A]">حسابي</h1>

      <section className="mt-6 rounded-2xl border border-[#E8E4DF] bg-white p-5">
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
        </div>
      </section>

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
              <OrderDetails key={order.id} order={order} />
            ))}
          </ul>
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
    </main>
  );
}
