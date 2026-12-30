"use client";

// ============================================
// 👤 لوحة الحساب — فورم واحد + تأكيد الكود جوّاه
// ============================================
//
// صفحة واحدة فيها فورم بيانات الملف كامل، وتحته زر «الدخول بحساب Google» بس.
// مفيش شاشة ربط، ومفيش صفحة دخول، ومفيش خطوة كود منفصلة: الكود بيتأكد في
// خانة صغيرة تحت خانة الهاتف، والفورم كله في مكانه.
//
// مين يشوف إيه:
//   entry          زائر جديد: الفورم فاضي + جوجل. مفيش طلبات.
//   phoneVerified  حساب رقم متحقق: الفورم للعرض/التعديل، والطلبات تحته.
//   google         جلسة جوجل: البريد مقفول على إيميل جوجل، والهاتف بيتأكد بكود.
// والطلبات ما تظهرش إلا لما الهوية تتطابق (identityStatus = matched).

import React, { useState } from "react";
import AreaSuggestions, { useAreaSearch } from "@/components/checkout/AreaSuggestions";
import { areaSelection } from "@/lib/addressFields";
import GoogleSignInButton from "./login/GoogleSignInButton";
import HideOrderButton from "./HideOrderButton";
import PhoneVerifyPanel from "./PhoneVerifyPanel";
import PasswordField from "./PasswordField";
import { normalizeEgyptMobile } from "@/lib/egyptPhone";
import OrderDetails from "./OrderDetails";

const card = "rounded-2xl border border-[#E5E7EB] bg-white p-4";
const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 text-[14px] outline-none focus:border-[#1D4ED8] read-only:bg-[#F6F7F9]";
const primary = "flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 text-[15px] font-bold text-white disabled:opacity-60";
const secondary = "flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[#D9D9D9] bg-white px-4 text-[15px] font-bold text-[#1F2937]";
const COMPLETION = ["firstName", "phone", "governorate", "city", "address", "birthdate"];
const STATUS = { fulfilled: "تم الشحن", shipped: "تم الشحن", prepared: "جاهز للشحن", delivered: "تم التسليم", returned: "مرتجع", cancelled: "ملغي", paid: "مدفوع", pending: "بانتظار الدفع" };
const statusLabel = (value) => STATUS[String(value || "").toLowerCase()] || "قيد التجهيز";

const MESSAGES = {
  invalid_phone: "رقم الهاتف غير صحيح.",
  send_failed: "تعذّر إرسال الكود الآن. يُرجى المحاولة بعد قليل.",
  resend_wait: "يمكنك طلب كود جديد بعد انتهاء العدّاد.",
  phone_hourly: "تم طلب أكواد كثيرة لهذا الرقم. يُرجى المحاولة بعد قليل.",
  ip_hourly: "تم طلب أكواد كثيرة من هذا الجهاز. يُرجى المحاولة بعد قليل.",
  daily_ceiling: "خدمة الأكواد غير متاحة الآن. يُرجى المحاولة لاحقًا.",
  accounts_disabled: "الحسابات غير متاحة الآن.",
  invalid_code: "الكود غير صحيح.",
  code_expired: "انتهت صلاحية الكود. اطلب كودًا جديدًا.",
  too_many_attempts: "محاولات كثيرة. اطلب كودًا جديدًا.",
  verify_unavailable: "تعذّر التحقق الآن. يُرجى المحاولة بعد قليل.",
  google_failed: "تعذّر تسجيل الدخول بـ Google، حاول مرة أخرى.",
  default: "تعذّر إتمام العملية، حاول مرة أخرى.",
};

function Field({ label, hint, ...props }) {
  return (
    <label className="block text-[13px] font-semibold">
      {label}
      <input {...props} className={input} />
      {hint ? <span className="mt-1 block text-[12px] font-normal text-[#6B7280]">{hint}</span> : null}
    </label>
  );
}

export default function GoogleAccount({
  initial = {},
  email = "",
  emailLocked = false,
  phoneVerified = false,
  entry = false,
  signup = false,
  notice = "",
  identityStatus = "matched",
  identityNote = "",
  accountDateState = "ok",
  orders = [],
  linkedOrders = [],
  hiddenOrders = [],
  memberSince = "",
  showReadError = false,
  nextCursor = "",
  // الإخفاء مربوط بالرقم المؤكد: جلسة جوجل بلا رقم متحقق ما بتعرضش الزر.
  canHide = phoneVerified,
  // جلسة بريد متحقَّق بكود: مفيش رقم ومفيش كلمة مرور، فما فيش تأكيد رقم
  // ولا تغيير كلمة مرور — والبريد نفسه هو الإثبات.
  emailVerified = false,
  // حساب البريد بيدخل على تاب الطلبات زي الموكاب، مش على فورم الملف:
  // الملف بيتعدّل من تاب «الملف الشخصي».
  startOnHome = false,
  // تاب البداية: من رابط (?tab=settings) أو الاختبار. الافتراضي الطلبات.
  initialTab = "orders",
  logout = null,
}) {
  // الرقم المعروض بيوصل من الملف أحيانًا بصيغة دولية (+201…): نعرضه محليًا
  // زي ما هيتحفظ، وأي قيمة مش موبايل مصري تفضل زي ما هي (رقم مقنّع مثلًا).
  const [values, setValues] = useState({
    ...initial,
    email: initial.email || email,
    phone: normalizeEgyptMobile(initial.phone) || initial.phone || "",
  });
  // الملف الكامل = الاسم والعنوان. جلسة جوجل بملف كامل بتشوف صفحتها وطلباتها؛
  // والملف الناقص بيفتح على الفورم (نفس الصفحة، مش خطوة).
  const profileComplete = Boolean(initial.firstName && initial.address);
  const [view, setView] = useState(entry || (!profileComplete && !startOnHome) ? "edit" : "home");
  // تلات تابات بس: الطلبات، بياناتي، الإعدادات.
  const [tab, setTab] = useState(["orders", "profile", "settings"].includes(initialTab) ? initialTab : "orders");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState({ kind: "", text: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // التسجيل: كلمة المرور + احتمال «البريد عنده حساب» (عرض إعادة التعيين).
  const [password, setPassword] = useState("");
  const [registered, setRegistered] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  // تأكيد الكود: جوّا الفورم، مش خطوة ولا صفحة.
  const [otpPhone, setOtpPhone] = useState("");
  const [otpStep, setOtpStep] = useState("idle"); // idle | sent | done
  const [otpCode, setOtpCode] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMessage, setOtpMessage] = useState("");

  const set = (event) => {
    const { name, type, checked, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: type === "checkbox" ? (checked ? "yes" : "") : value }));
    setError("");
  };
  const bind = (name) => ({ name, value: values[name] || "", onChange: set });

  // نفس بحث المنطقة المستخدم في صفحة الشيك أوت (نفس المسار العام ونفس
  // الاشتقاق): اختيار منطقة بيكتب اسمها في الحقل ويحدد محافظتها.
  const areaSearch = useAreaSearch({
    value: values.city,
    endpoint: "/api/bosta/area-search",
    onConfirm: () => {},
    onPick: (area) => {
      const picked = areaSelection(area);
      setValues((prev) => ({
        ...prev,
        city: picked.city || prev.city,
        governorate: picked.governorate || prev.governorate,
      }));
    },
  });
  const fullName = [values.firstName, values.lastName].filter(Boolean).join(" ");
  const percent = Math.round((COMPLETION.filter((key) => values[key]).length / COMPLETION.length) * 100);
  const canVerifyPhone = !phoneVerified && !emailVerified;

  async function requestCode() {
    // نفس التطبيع في كل شكل يكتبه العميل أو نجيبه من ملفه (‎+20 / 0020 / مسافات).
    const phone = normalizeEgyptMobile(values.phone);
    setOtpMessage("");
    if (!phone) { setOtpMessage(MESSAGES.invalid_phone); return; }
    // المعروض = اللي هيتحفظ: الصيغة المحلية.
    if (values.phone !== phone) setValues((prev) => ({ ...prev, phone }));
    if (!/^\S+@\S+\.\S+$/.test(String(values.email || email).trim())) { setOtpMessage("اكتب بريدك الإلكتروني أولًا."); return; }
    setOtpBusy(true);
    try {
      const response = await fetch("/api/account/otp/request", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { setOtpPhone(phone); setOtpStep("sent"); }
      else setOtpMessage(MESSAGES[result?.error] || MESSAGES.send_failed);
    } catch { setOtpMessage(MESSAGES.send_failed); }
    setOtpBusy(false);
  }

  async function confirmCode() {
    const code = String(otpCode || "").replace(/\D/g, "");
    setOtpMessage("");
    if (code.length < 4) { setOtpMessage(MESSAGES.invalid_code); return; }
    setOtpBusy(true);
    try {
      const response = await fetch("/api/account/otp/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        // البريد في نفس الطلب: هو اللي بيتربط بالرقم بعد التحقق.
        body: JSON.stringify({ phone: normalizeEgyptMobile(otpPhone || values.phone), code, email: values.email || email }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { setOtpStep("done"); await keepTyped(); window.location.reload(); return; }
      setOtpMessage(MESSAGES[result?.error] || MESSAGES.default);
    } catch { setOtpMessage(MESSAGES.default); }
    setOtpBusy(false);
  }

  // ما كتبه العميل قبل تأكيد الرقم لا يضيع: يُدمج (غير الفارغ فقط) مع المحفوظ.
  async function keepTyped() {
    const typed = Object.fromEntries(Object.entries(values).filter(([key, value]) => value && key !== "phone"));
    if (!typed.firstName && !typed.address) return;
    try {
      const saved = await fetch("/api/account/profile", { cache: "no-store" }).then((response) => response.json());
      await fetch("/api/account/profile", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...saved?.profile, ...typed }) });
    } catch { /* الدخول تم؛ يقدر يعيد كتابتها */ }
  }

  async function changePassword(event) {
    event.preventDefault();
    setSettingsMessage({ kind: "", text: "" });
    if (String(newPassword).length < 8) { setSettingsMessage({ kind: "error", text: "كلمة المرور الجديدة قصيرة: ٨ حروف على الأقل." }); return; }
    setSettingsBusy(true);
    try {
      const response = await fetch("/api/account/password/change", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) {
        setCurrentPassword(""); setNewPassword("");
        setSettingsMessage({ kind: "ok", text: "تم تغيير كلمة المرور." });
      } else if (result?.error === "invalid_credentials") {
        setSettingsMessage({ kind: "error", text: "كلمة المرور الحالية غير صحيحة." });
      } else {
        setSettingsMessage({ kind: "error", text: "تعذّر تغيير كلمة المرور. يُرجى المحاولة مرة أخرى." });
      }
    } catch { setSettingsMessage({ kind: "error", text: "تعذّر تغيير كلمة المرور. يُرجى المحاولة مرة أخرى." }); }
    setSettingsBusy(false);
  }

  async function saveOffers(next) {
    setValues((prev) => ({ ...prev, offers: next ? "yes" : "" }));
    setSettingsMessage({ kind: "", text: "" });
    try {
      const response = await fetch("/api/account/profile", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...values, offers: next ? "yes" : "" }) });
      setSettingsMessage(response.ok
        ? { kind: "ok", text: "تم حفظ تفضيل رسائل العروض." }
        : { kind: "error", text: "تعذّر حفظ التفضيل. يُرجى المحاولة مرة أخرى." });
    } catch { setSettingsMessage({ kind: "error", text: "تعذّر حفظ التفضيل. يُرجى المحاولة مرة أخرى." }); }
  }

  async function requestReset() {
    setResetSent(false);
    try {
      const response = await fetch("/api/account/password/reset", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: values.email || email }) });
      if (response.ok) setResetSent(true);
    } catch { /* نفس الرد: مفيش تسريب */ }
  }

  async function createAccount(event) {
    event.preventDefault();
    setError("");
    if (String(password).length < 8) { setError("كلمة المرور قصيرة: ٨ حروف على الأقل."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/account/signup", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, password }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { window.location.reload(); return; }
      if (result?.error === "email_registered") { setRegistered(true); return; }
      setError(result?.error === "invalid_email" ? "البريد الإلكتروني غير صحيح." : "تعذّر إنشاء الحساب. يُرجى المحاولة مرة أخرى.");
    } catch { setError("تعذّر إنشاء الحساب. يُرجى المحاولة مرة أخرى."); }
    setBusy(false);
  }

  async function save(event) {
    event.preventDefault();
    // الزائر الجديد ما عندوش جلسة: الحفظ بيبدأ بعد تأكيد الرقم.
    if (entry) return;
    setBusy(true);
    try {
      const response = await fetch("/api/account/profile", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const result = await response.json().catch(() => ({}));
      if (response.ok) setView("home");
      else setError(result.error === "invalid_fields" ? "يرجى التأكد من رقم الهاتف والبريد الإلكتروني." : "تعذّر الحفظ، يرجى المحاولة مرة أخرى.");
    } catch { setError("تعذّر الحفظ، يرجى المحاولة مرة أخرى."); }
    setBusy(false);
  }

  function googleSignIn(credential) {
    fetch("/api/account/google", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential }) })
      .then((response) => { if (response.ok) window.location.reload(); else setError(MESSAGES.google_failed); })
      .catch(() => setError(MESSAGES.google_failed));
  }

  // ── تأكيد الرقم: لوحة لوحدها — مفيش حقول ملف ولا زر جوجل ولا رابط تسجيل.
  if (view === "verify") {
    return (
      <PhoneVerifyPanel
        initialPhone={values.phone || ""}
        email={values.email || email}
        onCancel={() => setView("home")}
      />
    );
  }

  // ── الفورم: أول شاشة، والشاشة اللي بيعدّل منها بياناته.
  if (view === "edit" || entry) {
    return (
      <form onSubmit={signup ? createAccount : save} className="space-y-3">
        <div>
          <h1 className="text-[24px] font-bold">بياناتك</h1>
          <p className="mt-1 text-[14px] leading-7 text-[#545454]">تكتبها مرة واحدة، وتُملأ تلقائيًا في كل طلب.</p>
        </div>
        {notice ? (
          <p role="status" className="rounded-xl bg-[#EFF6FF] px-4 py-3 text-[13px] font-bold leading-6 text-[#1D4ED8]">{notice}</p>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="الاسم الأول" autoComplete="given-name" required {...bind("firstName")} />
          <Field label="اسم العائلة" autoComplete="family-name" {...bind("lastName")} />
        </div>
        <Field
          label="البريد الإلكتروني"
          type="email"
          dir="ltr"
          autoComplete="email"
          required
          readOnly={emailLocked}
          {...(emailLocked ? { value: email || values.email || "" } : bind("email"))}
        />
        <Field
          label={phoneVerified ? "رقم الهاتف (مؤكَّد)" : "رقم الهاتف"}
          type="tel"
          inputMode="numeric"
          dir="ltr"
          autoComplete="tel"
          required
          readOnly={phoneVerified}
          {...bind("phone")}
        />
        {/* التأكيد جوّا الفورم: خانة كود صغيرة تحت الهاتف، وبس. */}
        {canVerifyPhone && !signup && (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3">
            {otpStep === "sent" ? (
              <div className="space-y-2">
                <p className="text-[13px] text-[#545454]">بعتنالك كود على واتساب. اكتبه هنا.</p>
                <div className="flex gap-2">
                  <input
                    inputMode="numeric"
                    dir="ltr"
                    value={otpCode}
                    onChange={(event) => { setOtpCode(event.target.value); setOtpMessage(""); }}
                    className={input}
                    placeholder="الكود"
                    aria-label="كود التحقق"
                  />
                  <button type="button" onClick={confirmCode} disabled={otpBusy} className="h-[46px] shrink-0 rounded-[10px] bg-[#1D4ED8] px-4 text-[14px] font-bold text-white disabled:opacity-60">
                    {otpBusy ? "جارٍ…" : "تأكيد"}
                  </button>
                </div>
                <button type="button" onClick={requestCode} disabled={otpBusy} className="text-[12px] text-[#1D4ED8] underline">إعادة إرسال الكود</button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13px] text-[#545454]">أكّد رقمك بكود واتساب لتظهر طلباتك.</p>
                <button type="button" onClick={requestCode} disabled={otpBusy} className="shrink-0 rounded-[10px] border border-[#D9D9D9] bg-white px-4 py-2 text-[13px] font-bold text-[#1F2937] disabled:opacity-60">
                  {otpBusy ? "جارٍ…" : "أرسل الكود"}
                </button>
              </div>
            )}
            {otpMessage && <p role="alert" className="mt-2 text-[12px] font-bold text-[#B23B3B]">{otpMessage}</p>}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="المحافظة" autoComplete="address-level1" required {...bind("governorate")} />
          <div className="relative">
            <Field label="المدينة / المنطقة" autoComplete="address-level2" required {...bind("city")} />
            <AreaSuggestions {...areaSearch.panelProps} inline selectedGovernorate={values.governorate} />
          </div>
        </div>
        <Field label="العنوان بالتفصيل" autoComplete="street-address" required {...bind("address")} />
        <Field label="علامة مميزة (اختياري)" {...bind("landmark")} />
        <Field label="تاريخ الميلاد (اختياري)" type="date" {...bind("birthdate")} />
        <p className="text-[12px] text-[#666]">يُستخدم لتحسين الإعلانات، وهو اختياري.</p>
        <label className="flex min-h-[44px] items-start gap-3 text-[13px] leading-7">
          <input type="checkbox" name="offers" checked={values.offers === "yes"} onChange={set} className="mt-1 h-5 w-5" />
          أرغب في استلام العروض على واتساب (اختياري)
        </label>
        {signup && (
          <PasswordField
            id="signup-password"
            label="كلمة المرور"
            value={password}
            autoComplete="new-password"
            hint="٨ حروف على الأقل."
            onChange={(event) => { setPassword(event.target.value); setError(""); }}
          />
        )}
        {registered && (
          <div className="space-y-2 rounded-xl bg-[#EFF6FF] px-4 py-3 text-[13px] leading-6 text-[#1D4ED8]">
            <p className="font-bold">يوجد حساب مسجّل بهذا البريد الإلكتروني.</p>
            <p>تقدر تدخل بكلمة المرور، أو نبعثلك رابط لإعادة تعيينها.</p>
            {resetSent ? (
              <p className="font-bold">لو البريد عنده حساب، وصلك رابط إعادة التعيين.</p>
            ) : (
              <button type="button" onClick={requestReset} className="font-bold underline">أرسل رابط إعادة التعيين</button>
            )}
            <a href="/account" className="block font-bold underline">تسجيل الدخول</a>
          </div>
        )}
        {error && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{error}</p>}
        {signup ? (
          <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ إنشاء الحساب…" : "إنشاء الحساب"}</button>
        ) : entry ? (
          <p className="text-[12px] leading-6 text-[#6B7280]">أكّد رقمك بكود واتساب، وبعدها تُحفظ بياناتك.</p>
        ) : (
          <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ الحفظ…" : "حفظ البيانات"}</button>
        )}
        {!entry && (
          <button type="button" onClick={() => setView("home")} className="w-full py-2 text-[13px] text-[#1D4ED8] underline">رجوع</button>
        )}
        {/* تحت الفورم: زر جوجل، ومفيش أي حاجة تانية. */}
        {/* زر جوجل للزائر الجديد بس: العميل المسجّل ما بيشوفهوش في أي شاشة. */}
        {!signup && entry ? <GoogleSignInButton onCredential={googleSignIn} /> : null}
        {signup ? <a href="/account" className="block text-center text-[13px] text-[#1D4ED8] underline">لديك حساب؟ سجّل الدخول</a> : null}
      </form>
    );
  }

  // ── الحالة الطبيعية: ملخص + طلبات + بيانات.
  const last = orders.find((order) => !order.masked) || orders[0];
  const row = (label, hint, onClick) => (
    <button type="button" onClick={onClick} className="flex min-h-[48px] w-full items-center justify-between gap-3 border-b border-[#EEE] text-[15px]">
      <span>{label}</span><span className="text-[13px] text-[#6B7280]">{hint}</span>
    </button>
  );

  const tabButton = (key, label) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === key}
      onClick={() => setTab(key)}
      className={`flex-1 rounded-xl border px-3 py-2 text-[14px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
        tab === key
          ? "border-[#1D4ED8] bg-[#1D4ED8] text-white shadow-sm"
          : "border-[#D9D9D9] bg-white text-[#1F2937] hover:border-[#1D4ED8] hover:bg-[#F8FAFF]"
      }`}
    >
      {label}
    </button>
  );

  const ordersTab = (
    <div className="space-y-3">
      {identityNote ? (
        <div className={`${card} space-y-3`}>
          <p className="text-[14px] leading-7 text-[#545454]">{identityNote}</p>
          <a href="/collections/shop-all" className={primary}>ابدأ التسوق</a>
        </div>
      ) : notice ? null : last ? (
        <div className={card}>
          {last.masked ? (
            <>
              <div className="flex justify-between text-[14px]"><b>طلب سابق على حسابك</b><span className="font-bold text-[#166534]">{last.createdAtLabel || ""}</span></div>
              <p className="mt-1 text-[13px] text-[#545454]">{last.total} ج.م</p>
            </>
          ) : (
            <>
              <div className="flex justify-between text-[14px]"><b>طلب #{last.orderNumber || last.id}</b><span className="font-bold text-[#166534]">{statusLabel(last.status)}</span></div>
              <p className="mt-1 text-[13px] text-[#545454]">{(last.items || []).map((item) => item.title).filter(Boolean).join("، ")} · {last.total} ج.م</p>
            </>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a href="/track-order" className={primary}>تتبع الشحنة</a>
            <a href="/collections/shop-all" className={secondary}>تسوق مرة أخرى</a>
          </div>
        </div>
      ) : (
        <div className={`${card} space-y-3`}>
          <p className="text-[14px] text-[#545454]">لا توجد طلبات بعد.</p>
          <a href="/collections/shop-all" className={primary}>ابدأ التسوق</a>
        </div>
      )}

      {accountDateState !== "ok" && orders.length > 0 && (
        <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">
          تعذّر التحقّق من تاريخ إنشاء حسابك؛ لذلك لن نعرض تفاصيل الطلبات إلى حين التحقّق منه.
        </p>
      )}
      {notice ? (
        <p role="status" className="rounded-xl bg-[#EFF6FF] px-4 py-3 text-[13px] font-bold leading-6 text-[#1D4ED8]">{notice}</p>
      ) : null}
      {/* مدخل التأكيد من تاب الطلبات نفسه: ضغطة واحدة تفتح لوحة التأكيد الصغيرة. */}
      {canVerifyPhone && (
        <div className="space-y-2 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
          <p className="text-[14px] font-bold text-[#92400E]">رقم الهاتف غير مؤكد</p>
          <p className="text-[13px] leading-6 text-[#92400E]">أكّده بكود واتساب لتظهر طلباتك المرتبطة بالرقم.</p>
          <button
            type="button"
            onClick={() => setView("verify")}
            className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#B45309] bg-white px-4 text-[14px] font-bold text-[#92400E] transition hover:bg-[#FEF3C7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
          >
            تأكيد رقم الهاتف
          </button>
        </div>
      )}
      {showReadError ? (
        <p className="rounded-2xl border border-[#E8E4DF] bg-white p-6 text-center text-[14px] text-[#6B625B]">تعذر تحميل الطلبات الآن. حدّث الصفحة بعد قليل.</p>
      ) : orders.length === 0 && linkedOrders.length === 0 ? (
        identityNote || notice ? null : (
          <p className="rounded-2xl border border-dashed border-[#E8E4DF] p-6 text-center text-[14px] text-[#6B625B]">لا توجد طلبات مرتبطة بحسابك بعد.</p>
        )
      ) : (
        <ul className="divide-y divide-[#F0ECE7] rounded-2xl border border-[#E8E4DF] bg-white">
          {[...orders, ...linkedOrders].map((order) => (
            <li key={order.id}>
              <OrderDetails order={order} />
              {!order.masked && canHide && (
                <div className="px-3 pb-2 text-left"><HideOrderButton orderId={order.id} /></div>
              )}
            </li>
          ))}
        </ul>
      )}
      {nextCursor ? (
        <div className="text-center">
          <a href={`/account?cursor=${nextCursor}`} className="inline-block rounded-xl border border-[#E8E4DF] bg-white px-5 py-2 text-[13px] font-semibold text-[#1A1A1A] transition hover:border-[#1D4ED8] hover:bg-[#F8FAFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]">عرض المزيد من الطلبات</a>
        </div>
      ) : null}
      {canHide && hiddenOrders.length > 0 && (
        <details className="rounded-xl border border-[#E8E4DF] bg-white">
          <summary className="cursor-pointer px-3 py-2 text-[13px] font-bold text-[#1F2937]">الطلبات المخفية ({hiddenOrders.length})</summary>
          <ul className="divide-y divide-[#F0ECE7]">
            {hiddenOrders.map((row) => (
              <li key={row.ref} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px] text-[#545454]">
                <span>{row.createdAtLabel || "—"} · {row.total} ج.م</span>
                <HideOrderButton hiddenRef={row.ref} hidden={false} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );

  const profileTab = (
    <div className="space-y-3">
      <dl className={`${card} space-y-3 text-[14px]`}>
        <div className="flex justify-between gap-3"><dt className="text-[#8A8078]">الاسم</dt><dd className="font-semibold text-[#1A1A1A]">{fullName || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-[#8A8078]">البريد الإلكتروني</dt><dd className="font-semibold text-[#1A1A1A]" dir="ltr">{values.email || email || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-[#8A8078]">رقم الهاتف</dt><dd className="font-semibold text-[#1A1A1A]" dir="ltr">{values.phone || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-[#8A8078]">العنوان</dt><dd className="font-semibold text-[#1A1A1A]">{values.address ? `${values.address}${values.governorate ? ` — ${values.governorate}` : ""}` : "لم يُضف بعد"}</dd></div>
      </dl>
      <button type="button" onClick={() => setView("edit")} className={primary}>تعديل بياناتي</button>
      {canVerifyPhone && (
        <button type="button" onClick={() => setView("verify")} className={secondary}>تأكيد رقم الهاتف بكود واتساب</button>
      )}
    </div>
  );

  const settingsTab = (
    <div className="space-y-3">
      {!emailVerified && (
      <form onSubmit={changePassword} className={`${card} space-y-3`}>
        <h3 className="text-[15px] font-bold">تغيير كلمة المرور</h3>
        <PasswordField
          id="settings-current-password"
          label="كلمة المرور الحالية"
          value={currentPassword}
          autoComplete="current-password"
          onChange={(event) => { setCurrentPassword(event.target.value); setSettingsMessage({ kind: "", text: "" }); }}
        />
        <PasswordField
          id="settings-new-password"
          label="كلمة المرور الجديدة"
          value={newPassword}
          autoComplete="new-password"
          hint="٨ حروف على الأقل."
          onChange={(event) => { setNewPassword(event.target.value); setSettingsMessage({ kind: "", text: "" }); }}
        />
        <button type="submit" disabled={settingsBusy} className={primary}>{settingsBusy ? "جارٍ الحفظ…" : "حفظ كلمة المرور"}</button>
      </form>
      )}
      <div className={`${card} space-y-3`}>
        <h3 className="text-[15px] font-bold">رسائل العروض</h3>
        <label className="flex items-start gap-3 text-[13px] leading-7">
          <input type="checkbox" checked={values.offers === "yes"} onChange={(event) => saveOffers(event.target.checked)} className="mt-1 h-5 w-5" />
          أرغب في استلام العروض على واتساب
        </label>
        <p className="text-[12px] text-[#8A8078]">الحالة الحالية: {values.offers === "yes" ? "مفعّلة" : "غير مفعّلة"}</p>
      </div>
      {settingsMessage.text ? (
        <p role={settingsMessage.kind === "error" ? "alert" : "status"}
          className={`rounded-xl px-4 py-3 text-[13px] font-bold ${settingsMessage.kind === "error" ? "bg-[#FBEDED] text-[#B23B3B]" : "bg-[#ECFDF3] text-[#166534]"}`}>
          {settingsMessage.text}
        </p>
      ) : null}
      {logout ? <div className={card}>{logout}</div> : null}
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-[22px] font-bold">مرحبًا{values.firstName ? `، ${values.firstName}` : ""}</h2>
        <p className="text-[14px] text-[#545454]" dir="ltr">{values.email || email}</p>
        {memberSince && <p className="mt-1 text-[12px] text-[#8A8078]">عضو منذ {memberSince}</p>}
      </div>

      {percent < 100 && (
        <div className="space-y-2 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] p-4">
          <div className="flex justify-between text-[14px] font-bold">
            <span>اكتمل ملفك بنسبة {percent}%</span>
            <button type="button" onClick={() => { setTab("profile"); setView("edit"); }} className="rounded-lg px-2 py-1 text-[#1D4ED8] underline hover:bg-white/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]">أكمل</button>
          </div>
          <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 rounded bg-[#DBEAFE]">
            <div className="h-1.5 rounded bg-[#1D4ED8]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      <div role="tablist" aria-label="أقسام الحساب" className="flex gap-2">
        {tabButton("orders", "الطلبات")}
        {tabButton("profile", "بياناتي")}
        {tabButton("settings", "الإعدادات")}
      </div>

      <div role="tabpanel">
        {tab === "orders" ? ordersTab : tab === "profile" ? profileTab : settingsTab}
      </div>
    </div>
  );
}
