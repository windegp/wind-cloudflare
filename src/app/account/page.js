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

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { listAccountOrders, readAccountCreatedAtDetailed } from "@/lib/accountOrders";
import { readHiddenOrderIds } from "@/lib/accountOrderHides";
import LogoutButton from "@/components/account/LogoutButton";
import HideOrderButton from "@/app/account/HideOrderButton";

export const dynamic = "force-dynamic";

const AR_DATE = new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" });

const STATUS_LABELS = {
  paid: "مدفوع",
  pending_payment: "بانتظار الدفع",
  pending: "قيد التنفيذ",
};

function maskPhone(phone) {
  const digits = String(phone || "");
  if (digits.length < 4) return "";
  return `${"•".repeat(digits.length - 3)}${digits.slice(-3)}`;
}

// Intl.DateTimeFormat.format(new Date(NaN)) يرمي RangeError، وهذا يحوّل
// تاريخًا مشوّهًا إلى صفحة خطأ كاملة. القيمة غير الصالحة تُعرض فراغًا.
function formatDate(ms) {
  return Number.isFinite(ms) ? AR_DATE.format(new Date(ms)) : "";
}

// المسافة بين الرقم والعملة غير قابلة للكسر (U+00A0): الرقم و«ج.م» وحدة واحدة،
// فلا تنزل العملة وحدها إلى سطر ثانٍ داخل صندوق ضيق.
function formatMoney(value, currency) {
  const amount = Number(value || 0);
  const label = currency === "EGP" ? "ج.م" : String(currency || "");
  return `${amount.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00A0${label}`;
}

async function readAccountSession() {
  if (!isAccountOtpEnabled()) return null;
  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const parsed = await verifySessionToken({ token, secret });
  if (!parsed) return null;
  const record = await readSession(parsed.sessionId);
  if (!record || !sessionIsValid(record, Date.now())) return null;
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

  const phone = String(session.data?.phone || "");
  const params = (await searchParams) || {};
  const cursor = decodeCursor(params.cursor);
  // صفحة الحساب لا تسقط بسبب قراءة: أي فشل في القائمة يُعرض كتنبيه، لا كخطأ ٥٠٠.
  const rawPhone = String(session.data?.phone || "");
  let accountCreatedAt = null;
  let hiddenIds = new Set();
  let orders = [];
  let nextCursor = null;
  let ordersError = "";
  try {
    const dateRead = await readAccountCreatedAtDetailed(phone);
    accountCreatedAt = dateRead.value;
    hiddenIds = await readHiddenOrderIds(phone);
    const page = await listAccountOrders({ phone, rawPhone, accountCreatedAt, cursor, hiddenIds });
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
            <dd className="mt-1 font-semibold text-[#1A1A1A]">{formatDate(accountCreatedAt ? Date.parse(accountCreatedAt) : null) || "—"}</dd>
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
              <li key={order.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-4 text-[14px]">
                <span className="min-w-0 font-semibold text-[#1A1A1A]">
                  {order.masked
                    ? "طلب سابق على حسابك"
                    : order.orderNumber ? `طلب رقم ${order.orderNumber}` : "طلب"}
                </span>
                <span className="whitespace-nowrap text-[#6B625B]">{formatDate(order.createdAtMs)}</span>
                <span className="whitespace-nowrap text-[#6B625B]">{order.masked ? "بانتظار تأكيد رقم الطلب" : (STATUS_LABELS[order.status] || "غير محدد")}</span>
                <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-[#1A1A1A]">{formatMoney(order.total, order.currency)}</span>
                <HideOrderButton orderId={order.id} />
              </li>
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
