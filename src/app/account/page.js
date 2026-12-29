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
import EmailSignIn from "./EmailSignIn";
import SignedInAccount from "./SignedInAccount";
import PasswordResetPanel from "./PasswordResetPanel";
import { readProfile } from "@/lib/googleProfile";
import { cookies } from "next/headers";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { ACCOUNT_ORDERS_LIST_MAX, listAccountOrders, listAllAccountOrders, listHiddenOrders, readAccountCreatedAtDetailed, readAccountCreatedAtByEmail, emailOrderRows, resolveAccountDateMs, subOrderDocs, subOrderRows, mergeOrderRows } from "@/lib/accountOrders";
import { IDENTITY_STATUS, resolveEmailIdentity, resolveGoogleIdentity, resolveIdentity } from "@/lib/accountIdentity";
import { readAccountProfile, readCredential } from "@/lib/accountCredentials";
import { listOrdersByEmail } from "@/lib/accountOrders";
import { readAccountLink } from "@/lib/accountLink";
import LogoutButton from "@/components/account/LogoutButton";
import { formatDate, maskPhone } from "@/app/account/accountFormat";
import { readProfileExtras } from "@/lib/accountProfileExtras";

export const dynamic = "force-dynamic";

async function readAccountSession() {
  const secret = process.env.ACCOUNT_SESSION_SECRET;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const parsed = await verifySessionToken({ token, secret });
  if (!parsed) return null;
  const record = await readSession(parsed.sessionId);
  if (!record || !sessionIsValid(record, Date.now())) return null;
  // مفتاح أكواد واتساب يخص جلسات الرقم فقط؛ دخول جوجل ودخول البريد مستقلان عنه.
  const emailSession = record.data?.method === "email" && Boolean(record.data?.email);
  if (!record.data?.googleSub && !emailSession && !isAccountOtpEnabled()) return null;
  return record;
}

// رسالة الحالة الوحيدة اللي العميل يشوفها لما الهوية ما تتطابقش: مفيش أي
// تفاصيل عن الحساب التاني، ولا حتى إن فيه حساب.
const NEW_CUSTOMER_NOTE = "أهلًا بك. مفيش طلبات سابقة على الحساب ده — أي طلب جديد هيظهر هنا.";
const UNVERIFIED_NOTE = "أكّد رقم هاتفك بكود واتساب، وبعدها تظهر طلباتك هنا.";

// اسم العميل كما حفظه في ملفه: الاسم الأول واسم العائلة، وبلا شرطة لو ناقص.
function profileNameOf(profile) {
  const first = String(profile?.firstName || "").trim();
  const last = String(profile?.lastName || "").trim();
  return [first, last].filter(Boolean).join(" ");
}

export default async function AccountPage({ searchParams }) {
  const session = await readAccountSession();
  const params = (await searchParams) || {};
  const cursor = decodeCursor(params.cursor);

  // زائر جديد: شاشة دخول واحدة بالبريد (بريد ← رمز ٦ أرقام)، وتحتها «أو» ثم
  // زر Google. مسار كلمة المرور فضل موجودًا في الـAPI وفي مكوّنه، لكنه مش
  // معروض على الشاشة (قرار المالك: التكلفة صفر لكل دخول).
  // مفيش قراءة طلبات في أي حالة من حالات الزائر.
  if (!session) {
    const mode = String(params.mode || "");
    return (
      <main className="mx-auto w-full max-w-md px-4 py-8 text-[#1F2937]" dir="rtl">
        <h1 className="sr-only">حسابي</h1>
        {mode === "reset" ? (
          <PasswordResetPanel token={String(params.token || "")} />
        ) : mode === "signup" ? (
          <GoogleAccount entry signup initial={{}} email="" />
        ) : (
          <EmailSignIn />
        )}
      </main>
    );
  }

  // ── حساب بكلمة مرور: الطلبات تظهر بس بعد إثبات الملكية (بريد مؤكَّد من
  // رابط، أو رقم متحقق بكود). قبل كده: الملف + تنبيه رسمي، والتسجيل نفسه
  // عمره ما بيتوقف على التحقق.
  if (session.data?.method === "password" && session.data?.accountId) {
    const accountId = String(session.data.accountId);
    let credential = null;
    try { credential = await readCredential(accountId); } catch (_) { credential = null; }
    const data = credential?.data || {};
    const accountEmail = String(data.email || session.data.email || "");
    const accountPhone = String(data.phone || session.data.phone || "");
    const emailVerified = Boolean(data.emailVerifiedAt);
    const phoneVerified = Boolean(data.phoneVerifiedAt) && Boolean(accountPhone);

    let profile = {};
    try { profile = await readAccountProfile({ accountId, phone: accountPhone }); } catch (_) { /* فاضي */ }

    let orders = [];
    let linkedOrders = [];
    let hiddenOrders = [];
    let accountDateState = "ok";
    let memberSinceMs = null;
    let showReadError = false;

    if (phoneVerified) {
      const identity = await resolveIdentity({ phone: accountPhone, email: accountEmail, phoneVerified: true });
      if (identity.status === IDENTITY_STATUS.MATCHED) {
        try {
          const dateRead = await readAccountCreatedAtDetailed(accountPhone);
          accountDateState = dateRead.state || "missing";
          const accountDate = await resolveAccountDateMs(accountPhone, { accountCreatedAt: dateRead.value });
          memberSinceMs = accountDate.ms;
          const page = await listAccountOrders({ phone: accountPhone, rawPhone: accountPhone, accountCreatedAt: dateRead.value, accountDateMs: accountDate.ms, cursor });
          orders = page.orders;
          showReadError = Boolean(page.error) && orders.length === 0;
          hiddenOrders = await listHiddenOrders({ phone: accountPhone, rawPhone: accountPhone }).catch(() => []);
        } catch (_) { orders = []; showReadError = true; }
      }
    } else if (emailVerified) {
      // بريد مؤكَّد = ملكية مثبتة للطلبات المسجَّلة على نفس البريد.
      try {
        orders = await listOrdersByEmail(accountEmail);
        hiddenOrders = await listHiddenOrders({ googleSub: "" }).catch(() => []);
      } catch (_) { orders = []; showReadError = true; }
    }

    const notice = phoneVerified || emailVerified
      ? ""
      : "سجل الطلبات يظهر بعد تأكيد بريدك الإلكتروني من الرابط المرسل إليك، أو بعد تأكيد رقم هاتفك بكود واتساب.";

    const extras = await readProfileExtras({ email: accountEmail, phone: accountPhone });
    return (
      <main className="mx-auto w-full max-w-md text-[#1F2937]" dir="rtl">
        <h1 className="sr-only">حسابي</h1>
        <SignedInAccount
          profile={profile}
          name={profileNameOf(profile)}
          email={accountEmail}
          addresses={extras.addresses}
          marketing={extras.marketing}
          phone={accountPhone || profile.phone || ""}
          notice={notice}
          identityNote=""
          orders={orders}
          linkedOrders={linkedOrders}
          hiddenOrders={hiddenOrders}
          memberSince={formatDate(memberSinceMs)}
          showReadError={showReadError}
          accountDateState={accountDateState}
          canHide={phoneVerified}
          initialTab={String(params.tab || "")}
          logout={<LogoutButton />}
        />
      </main>
    );
  }

  const isGoogle = Boolean(session.data?.googleSub);
  const phone = isGoogle ? "" : String(session.data?.phone || "");
  const email = String(session.data?.email || "");

  // ── حساب بريد متحقَّق بكود: الطلبات المسجَّلة على نفس البريد، وبس.
  // رقم غير متحقق في الجلسة (أو مكتوب في الملف) ما بيفتحش أي طلب رقمه.
  if (session.data?.method === "email") {
    const accountEmail = String(session.data.email || "");
    const identity = await resolveEmailIdentity({ email: accountEmail, emailVerified: Boolean(session.data.emailVerifiedAt) });
    let profile = {};
    try { profile = await readAccountProfile({ accountId: accountEmail }); } catch (_) { /* فاضي */ }
    let orders = [];
    let hiddenOrders = [];
    let readError = false;
    if (identity.showOrders) {
      try {
        orders = await listOrdersByEmail(accountEmail);
        hiddenOrders = await listHiddenOrders({ googleSub: "" }).catch(() => []);
      } catch (_) { orders = []; readError = true; }
    }
    const extras = await readProfileExtras({ email: accountEmail });
    return (
      <main className="mx-auto w-full max-w-md text-[#1F2937]" dir="rtl">
        <h1 className="sr-only">حسابي</h1>
        <SignedInAccount
          profile={profile}
          name={profileNameOf(profile)}
          email={accountEmail}
          addresses={extras.addresses}
          marketing={extras.marketing}
          phone={String(profile?.phone || "")}
          notice=""
          identityNote=""
          orders={orders}
          hiddenOrders={hiddenOrders}
          showReadError={readError}
          canHide={false}
          initialTab={String(params.tab || "")}
          logout={<LogoutButton />}
        />
      </main>
    );
  }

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
        // تاريخ الحساب من مستند العميل: بيمنع إخفاء المبالغ (اللي كان بيحصل
        // لأن التاريخ غير متحقق)، وبيعتّم طلبًا أقدم من التاريخ بنفس القاعدة.
        const accountCreatedAt = await readAccountCreatedAtByEmail(email);
        const accountDateMs = (await resolveAccountDateMs("", { accountCreatedAt })).ms;
        // الطلبات بالهوية (sub) + الطلبات المسجلة على نفس البريد المتحقق من
        // توكن جوجل — نفس ما بتشوفه جلسة كود الإيميل، بنفس قواعد التعتيم.
        const [subRows, mailRows] = await Promise.all([
          subOrderRows(identity.googleSub, { ownershipProven: true, accountDateMs }),
          emailOrderRows(email, { accountDateMs }),
        ]);
        const seenIds = new Set(subRows.map((row) => row.id));
        orders = [...subRows, ...mailRows.filter((row) => !seenIds.has(row.id))]
          .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
        hiddenOrders = await listHiddenOrders({ googleSub: identity.googleSub }).catch(() => []);
      } catch (_) { orders = []; hiddenOrders = []; }
    }
    const extras = await readProfileExtras({ email });
    return (
      <main className="mx-auto w-full max-w-md text-[#1F2937]" dir="rtl">
        <h1 className="sr-only">حسابي</h1>
        <SignedInAccount
          profile={profile}
          name={profileNameOf(profile)}
          email={email}
          addresses={extras.addresses}
          marketing={extras.marketing}
          emailChangeable={false}
          phone={String(profile?.phone || "")}
          notice=""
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

  const extras = await readProfileExtras({ email: identity.ownerEmail || email, phone });
  return (
    <main className="mx-auto w-full max-w-md text-[#1F2937]" dir="rtl">
      <h1 className="sr-only">حسابي</h1>
      <SignedInAccount
        profile={profile}
        name={profileNameOf(profile)}
        email={identity.ownerEmail || email}
        addresses={extras.addresses}
        marketing={extras.marketing}
        phone={maskPhone(phone)}
        notice=""
        identityNote={showOrders ? "" : (identity.status === IDENTITY_STATUS.MATCHED ? "" : NEW_CUSTOMER_NOTE)}
        orders={orders}
        linkedOrders={linkedOrders}
        hiddenOrders={hiddenOrders}
        memberSince={formatDate(memberSinceMs)}
        showReadError={showReadError}
        accountDateState={accountDateState}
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
