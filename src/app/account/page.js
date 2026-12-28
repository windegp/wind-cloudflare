// ============================================
// 👤 /account — صفحة الحساب الموحّدة
// ============================================
//
// صفحة واحدة: فورم بيانات الملف كامل، وتحته زر «الدخول بحساب Google» بس.
// مفيش صفحة دخول، ومفيش خطوة كود: الكود تأكيد داخلي في نفس الفورم.
//
// مكوّن خادم: يقرأ الجلسة ويتحقق منها، ويقرأ الطلبات على السيرفر فقط.
// الطلبات مقيّدة بالهوية (src/lib/accountIdentity.js): رقم متحقق في الجلسة
// الحالية + بريد مطابق للمحفوظ، وإلا فعميل جديد بلا طلبات قديمة.

import GoogleAccount from "./GoogleAccount";
import { readProfile } from "@/lib/googleProfile";
import { cookies } from "next/headers";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { ACCOUNT_ORDERS_LIST_MAX, listAccountOrders, listAllAccountOrders, listHiddenOrders, readAccountCreatedAtDetailed, resolveAccountDateMs, subOrderDocs, subOrderRows, mergeOrderRows } from "@/lib/accountOrders";
import { IDENTITY_STATUS, resolveGoogleIdentity, resolveIdentity } from "@/lib/accountIdentity";
import { readAccountLink } from "@/lib/accountLink";
import LogoutButton from "@/components/account/LogoutButton";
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

// رسالة الحالة الوحيدة اللي العميل يشوفها لما الهوية ما تتطابقش: مفيش أي
// تفاصيل عن الحساب التاني، ولا حتى إن فيه حساب.
const NEW_CUSTOMER_NOTE = "أهلًا بك. مفيش طلبات سابقة على الحساب ده — أي طلب جديد هيظهر هنا.";
const UNVERIFIED_NOTE = "أكّد رقم هاتفك بكود واتساب، وبعدها تظهر طلباتك هنا.";

export default async function AccountPage({ searchParams }) {
  const session = await readAccountSession();
  const params = (await searchParams) || {};
  const cursor = decodeCursor(params.cursor);

  // زائر جديد: الفورم وحده + زر جوجل. مفيش قراءة طلبات ولا أي بيانات حساب.
  if (!session) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-8 text-[#1F2937]" dir="rtl">
        <h1 className="sr-only">حسابي</h1>
        <GoogleAccount entry initial={{}} email="" />
      </main>
    );
  }

  const isGoogle = Boolean(session.data?.googleSub);
  const phone = isGoogle ? "" : String(session.data?.phone || "");
  const email = String(session.data?.email || "");

  // ── حساب جوجل: نفس الفورم، والبريد مقفول على إيميل جوجل المؤكد.
  // الطلبات المسجَّلة على نفس هوية جوجل دي تظهر بلا حاجة لكود واتساب (التوكن
  // الموقّع هو الإثبات). وأي طلب مربوط برقم — حتى لو رقمه — ما بيظهرش هنا:
  // قراءة الطلبات بالـsub وحده، وطلبات الرقم محتاجة رقم متحقق في الجلسة.
  if (isGoogle) {
    let profile = {};
    try {
      profile = await readProfile({ method: "google", sub: session.data.googleSub, email });
    } catch (_) { /* تعذّر قراءة الملف: الفورم فاضي */ }
    const identity = await resolveGoogleIdentity({ googleSub: session.data.googleSub });
    let orders = [];
    let hiddenOrders = [];
    if (identity.showOrders) {
      try {
        orders = await subOrderRows(identity.googleSub, { ownershipProven: true });
        hiddenOrders = await listHiddenOrders({ googleSub: identity.googleSub }).catch(() => []);
      } catch (_) { orders = []; hiddenOrders = []; }
    }
    return (
      <main className="mx-auto w-full max-w-md px-4 py-8 text-[#1F2937]" dir="rtl">
        <h1 className="sr-only">حسابي</h1>
        <GoogleAccount
          initial={profile}
          email={email}
          emailLocked
          identityStatus={identity.status}
          identityNote=""
          orders={orders}
          hiddenOrders={hiddenOrders}
          canHide={false}
          logout={<LogoutButton />}
        />
      </main>
    );
  }

  // ── حساب رقم: الرقم متحقق في الجلسة دي، والبريد المربوط هو اللي اتكتب وقت
  // التحقق (أو إيميل جوجل لو التحقق بدأ من هناك).
  let profile = {};
  try { profile = await readProfile({ method: "phone", phone, email }); } catch (_) { /* فاضي */ }

  const identity = await resolveIdentity({ phone, email: session.data?.email, phoneVerified: true });
  const showOrders = identity.status === IDENTITY_STATUS.MATCHED;

  let orders = [];
  let nextCursor = null;
  let ordersError = "";
  let linkedOrders = [];
  let hiddenOrders = [];
  let accountDateState = "ok";
  let memberSinceMs = null;
  let linkedGoogleSub = "";

  if (showOrders) {
    try {
      const dateRead = await readAccountCreatedAtDetailed(phone);
      accountDateState = dateRead.state || "missing";
      const accountDate = await resolveAccountDateMs(phone, { accountCreatedAt: dateRead.value });
      memberSinceMs = accountDate.ms;
      const page = await listAccountOrders({ phone, rawPhone: phone, accountCreatedAt: dateRead.value, accountDateMs: accountDate.ms, cursor });
      orders = page.orders;
      nextCursor = page.nextCursor;
      ordersError = page.error || "";
      // طلبات حساب Google المرتبط (لو فيه ربط قديم): نفس قواعد التعتيم.
      const seen = new Set(orders.map((order) => order.id));
      const link = await readAccountLink({ phone });
      linkedGoogleSub = link.status === "linked" ? String(link.googleSub || "") : "";
      if (linkedGoogleSub) {
        linkedOrders = (await subOrderRows(linkedGoogleSub, { accountDateMs: accountDate.ms }))
          .filter((order) => !seen.has(order.id));
      }
      hiddenOrders = await listHiddenOrders({ phone, rawPhone: phone, googleSub: linkedGoogleSub }).catch(() => []);
    } catch (error) {
      ordersError = error?.code || "UNEXPECTED";
    }
  }
  const showReadError = Boolean(ordersError) && orders.length === 0;

  return (
    <main className="mx-auto w-full max-w-md px-4 py-8 text-[#1F2937]" dir="rtl">
      <h1 className="sr-only">حسابي</h1>
      <GoogleAccount
        initial={{ ...profile, phone: maskPhone(phone) }}
        email={identity.ownerEmail || email}
        emailLocked={Boolean(identity.ownerEmail || email)}
        phoneVerified
        identityStatus={identity.status}
        identityNote={showOrders ? "" : (identity.status === IDENTITY_STATUS.MATCHED ? "" : NEW_CUSTOMER_NOTE)}
        accountDateState={accountDateState}
        orders={orders}
        linkedOrders={linkedOrders}
        hiddenOrders={hiddenOrders}
        memberSince={formatDate(memberSinceMs)}
        showReadError={showReadError}
        nextCursor={nextCursor ? encodeCursor(nextCursor) : ""}
        logout={<LogoutButton />}
      />
    </main>
  );
}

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
