"use client";

// حساب عميل جوجل: فورم «بياناتك» حتى تكتمل، ثم صفحة «حسابي» بملخص.
import React, { useState } from "react";
import { EGYPT_GOVERNORATES } from "@/lib/governorates";
import GoogleSignInButton from "./login/GoogleSignInButton";

const card = "rounded-2xl border border-[#E5E7EB] bg-white p-4";
const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 text-[14px] outline-none focus:border-[#1D4ED8] read-only:bg-[#F6F7F9]";
const primary = "flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 text-[15px] font-bold text-white disabled:opacity-60";
const secondary = "flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[#D9D9D9] bg-white px-4 text-[15px] font-bold text-[#1F2937]";
const COMPLETION = ["firstName", "phone", "governorate", "city", "address", "birthdate"];
const STATUS = { fulfilled: "تم الشحن", shipped: "تم الشحن", delivered: "تم التسليم", cancelled: "ملغي" };
const statusLabel = (data) => STATUS[String(data["Fulfillment Status"] || "").toLowerCase()] || "قيد التجهيز";
const LINK_MESSAGES = {
  invalid_phone: "رقم الهاتف غير صحيح.",
  code_expired: "انتهت صلاحية الكود، اطلب كودًا جديدًا.",
  invalid_code: "الكود غير صحيح.",
  too_many_attempts: "تجاوزت عدد المحاولات، حاول بعد قليل.",
  resend_wait: "انتظر قليلًا قبل طلب كود جديد.",
  phone_linked_elsewhere: "هذا الرقم مرتبط بحساب Google آخر. سجّل الدخول بالرقم نفسه للوصول إليه.",
  link_failed: "تعذّر ربط الحسابين الآن، حاول مرة أخرى.",
  link_conflict: "تعذّر ربط الحسابين الآن، حاول مرة أخرى.",
  google_failed: "تعذّر تسجيل الدخول بـ Google، حاول مرة أخرى.",
  default: "تعذّر إتمام العملية، حاول مرة أخرى.",
};

function Field({ label, ...props }) {
  return <label className="block text-[13px] font-semibold">{label}<input {...props} className={input} /></label>;
}

// byPhone: الرقم مؤكَّد ومعروض مخفيًا، والإيميل يكتبه العميل، وقائمة طلباته تعرضها الصفحة.
export default function GoogleAccount({ initial, email, fallbackName = "", orders = [], phoneOrders = [], link = { linked: false, phoneMasked: "" }, logout, byPhone = false }) {
  const [values, setValues] = useState(initial);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkPhone, setLinkPhone] = useState("");
  const [linkCode, setLinkCode] = useState("");
  const [linkStep, setLinkStep] = useState("phone");
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [view, setView] = useState(initial.phone && initial.address ? "home" : "edit");
  const [showOrders, setShowOrders] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (event) => {
    const { name, type, checked, value } = event.target;
    setValues({ ...values, [name]: type === "checkbox" ? (checked ? "yes" : "") : value });
    setError("");
  };
  const bind = (name) => ({ name, value: values[name] || "", onChange: set });
  const fullName = [values.firstName, values.lastName].filter(Boolean).join(" ") || fallbackName;
  const percent = Math.round((COMPLETION.filter((key) => values[key]).length / COMPLETION.length) * 100);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch("/api/account/profile", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const result = await response.json().catch(() => ({}));
      if (response.ok) setView("home");
      else setError(result.error === "invalid_fields" ? "يرجى التأكد من رقم الهاتف والبريد الإلكتروني." : "تعذّر الحفظ، يرجى المحاولة مرة أخرى.");
    } catch {
      setError("تعذّر الحفظ، يرجى المحاولة مرة أخرى.");
    }
    setBusy(false);
  }

  async function sendLinkCode(event) {
    event?.preventDefault?.();
    if (linkBusy) return;
    setLinkBusy(true);
    setLinkError("");
    try {
      const response = await fetch("/api/account/otp/request", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: linkPhone }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) setLinkStep("code");
      else setLinkError(LINK_MESSAGES[result?.error] || LINK_MESSAGES.default);
    } catch {
      setLinkError(LINK_MESSAGES.default);
    }
    setLinkBusy(false);
  }

  async function confirmLink(event) {
    event.preventDefault();
    if (linkBusy) return;
    setLinkBusy(true);
    setLinkError("");
    try {
      const response = await fetch("/api/account/otp/verify", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: linkPhone, code: linkCode }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { window.location.reload(); return; }
      setLinkError(LINK_MESSAGES[result?.error] || LINK_MESSAGES.default);
    } catch {
      setLinkError(LINK_MESSAGES.default);
    }
    setLinkBusy(false);
  }

  async function linkWithGoogle(credential) {
    setLinkError("");
    try {
      const response = await fetch("/api/account/google", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success) { window.location.href = "/account"; return; }
      setLinkError(LINK_MESSAGES[result?.error] || LINK_MESSAGES.default);
    } catch {
      setLinkError(LINK_MESSAGES.default);
    }
  }

  if (view === "edit") {
    return (
      <form onSubmit={save} className="space-y-3">
        <div>
          <h1 className="text-[24px] font-bold">بياناتك</h1>
          <p className="mt-1 text-[14px] leading-7 text-[#545454]">تكتبها مرة واحدة، وتُملأ تلقائيًا في كل طلب.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="الاسم الأول" autoComplete="given-name" required {...bind("firstName")} />
          <Field label="اسم العائلة" autoComplete="family-name" {...bind("lastName")} />
        </div>
        {byPhone
          ? <Field label="البريد الإلكتروني" type="email" autoComplete="email" dir="ltr" {...bind("email")} />
          : <Field label="البريد الإلكتروني (من حساب Google)" value={email} readOnly dir="ltr" />}
        {byPhone
          ? <Field label="رقم الهاتف (مؤكَّد)" value={initial.phone} readOnly dir="ltr" />
          : <Field label="رقم الهاتف" type="tel" inputMode="numeric" autoComplete="tel" dir="ltr" required {...bind("phone")} />}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-[13px] font-semibold">المحافظة
            <select className={input} required {...bind("governorate")}>
              <option value="">اختر</option>
              {EGYPT_GOVERNORATES.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          <Field label="المدينة / المنطقة" autoComplete="address-level2" required {...bind("city")} />
        </div>
        <Field label="العنوان بالتفصيل" autoComplete="street-address" required {...bind("address")} />
        <Field label="علامة مميزة (اختياري)" {...bind("landmark")} />
        <Field label="تاريخ الميلاد (اختياري)" type="date" {...bind("birthdate")} />
        <label className="flex min-h-[44px] items-start gap-3 text-[13px] leading-7">
          <input type="checkbox" name="offers" checked={values.offers === "yes"} onChange={set} className="mt-1 h-5 w-5" />
          أرغب في استلام العروض على واتساب (اختياري)
        </label>
        {error && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{error}</p>}
        <button type="submit" disabled={busy} className={primary}>{busy ? "جارٍ الحفظ…" : "حفظ البيانات"}</button>
        <button type="button" onClick={() => setView("home")} className="w-full py-2 text-[13px] text-[#1D4ED8] underline">سأضيف العنوان لاحقًا</button>
      </form>
    );
  }

  const last = orders[0];
  const row = (label, hint, onClick) => (
    <button type="button" onClick={onClick} className="flex min-h-[48px] w-full items-center justify-between gap-3 border-b border-[#EEE] text-[15px]">
      <span>{label}</span><span className="text-[13px] text-[#6B7280]">{hint}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-[22px] font-bold">مرحبًا{values.firstName || fallbackName ? `، ${values.firstName || fallbackName}` : ""}</h2>
        <p className="text-[14px] text-[#545454]" dir="ltr">{byPhone ? values.email : email}</p>
      </div>
      {percent < 100 && (
        <div className="space-y-2 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] p-4">
          <div className="flex justify-between text-[14px] font-bold">
            <span>اكتمل ملفك بنسبة {percent}%</span>
            <button type="button" onClick={() => setView("edit")} className="text-[#1D4ED8] underline">أكمل</button>
          </div>
          <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 rounded bg-[#DBEAFE]">
            <div className="h-1.5 rounded bg-[#1D4ED8]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}
      {byPhone ? null : last ? (
        <div className={card}>
          <div className="flex justify-between text-[14px]"><b>طلب #{last.data["Order Number"] || last.id}</b><span className="font-bold text-[#166534]">{statusLabel(last.data)}</span></div>
          <p className="mt-1 text-[13px] text-[#545454]">{(last.data.lineItems || []).map((item) => item.title || item.name).filter(Boolean).join("، ")} · {last.data.Total} ج.م</p>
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
      {linkOpen && (
        <div className={`${card} space-y-3`}>
          {link.linked ? (
            <>
              <p className="text-[14px] leading-7 text-[#545454]">
                {byPhone
                  ? "حسابك مرتبط بحساب Google، وتظهر طلبات الحسابين معًا في هذه الصفحة."
                  : `رقم الهاتف المؤكد ${link.phoneMasked} مرتبط بحسابك، وتظهر طلباته هنا.`}
              </p>
              <button type="button" onClick={() => setLinkOpen(false)} className={secondary}>إغلاق</button>
            </>
          ) : byPhone ? (
            <>
              <p className="text-[14px] leading-7 text-[#545454]">اربط حسابك بحساب Google لتظهر طلبات الحسابين في مكان واحد.</p>
              {linkError && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{linkError}</p>}
              <GoogleSignInButton onCredential={linkWithGoogle} />
              <button type="button" onClick={() => setLinkOpen(false)} className={secondary}>إلغاء</button>
            </>
          ) : linkStep === "phone" ? (
            <form onSubmit={sendLinkCode} className="space-y-3">
              <p className="text-[14px] leading-7 text-[#545454]">أكّد رقم هاتفك بكود واتساب، وستظهر طلباته داخل حسابك.</p>
              <Field label="رقم الهاتف" type="tel" inputMode="numeric" dir="ltr" required
                value={linkPhone} onChange={(event) => { setLinkPhone(event.target.value); setLinkError(""); }} />
              {linkError && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{linkError}</p>}
              <button type="submit" disabled={linkBusy} className={primary}>{linkBusy ? "جارٍ الإرسال…" : "أرسل الكود"}</button>
              <button type="button" onClick={() => setLinkOpen(false)} className={secondary}>إلغاء</button>
            </form>
          ) : (
            <form onSubmit={confirmLink} className="space-y-3">
              <p className="text-[14px] leading-7 text-[#545454]">أرسلنا كودًا على واتساب إلى {linkPhone}.</p>
              <Field label="كود التحقق" inputMode="numeric" dir="ltr" required
                value={linkCode} onChange={(event) => { setLinkCode(event.target.value); setLinkError(""); }} />
              {linkError && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{linkError}</p>}
              <button type="submit" disabled={linkBusy} className={primary}>{linkBusy ? "جارٍ التأكيد…" : "تأكيد وربط"}</button>
              <button type="button" onClick={sendLinkCode} disabled={linkBusy} className={secondary}>إعادة إرسال الكود</button>
            </form>
          )}
        </div>
      )}
      <div>
        {!byPhone && row("طلباتي", orders.length + phoneOrders.length ? `${orders.length + phoneOrders.length}` : "لا توجد", () => setShowOrders(!showOrders))}
        {showOrders && orders.map(({ id, data }) => (
          <div key={id} className="flex justify-between border-b border-[#EEE] bg-[#F9FAFB] px-3 py-2 text-[13px]">
            <span>طلب #{data["Order Number"] || id} · {statusLabel(data)}</span><span className="font-bold">{data.Total} ج.م</span>
          </div>
        ))}
        {showOrders && phoneOrders.map((order) => (
          <div key={order.id} className="flex justify-between border-b border-[#EEE] bg-[#F9FAFB] px-3 py-2 text-[13px]">
            <span>{order.masked ? "طلب مرتبط برقمك المؤكد" : `طلب #${order.orderNumber}`}</span>
            <span className="font-bold">{order.total} ج.م</span>
          </div>
        ))}
        {row("عنواني", values.address ? values.governorate : "أضف عنوانك", () => setView("edit"))}
        {row("بياناتي", fullName, () => setView("edit"))}
        {byPhone
          ? row(link.linked ? "الدخول بـ Google" : "ربط حساب Google", link.linked ? "مربوط" : "غير مربوط", () => { setLinkError(""); setLinkOpen(true); })
          : row("رقم الهاتف المؤكد", link.linked ? link.phoneMasked : "غير مربوط", () => { setLinkError(""); setLinkOpen(true); })}
        {row("رسائل العروض", values.offers === "yes" ? "واتساب" : "غير مفعّلة", () => setView("edit"))}
        <div className="pt-4">{logout}</div>
      </div>
    </div>
  );
}
