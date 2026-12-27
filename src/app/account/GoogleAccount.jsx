"use client";

// حساب عميل جوجل: فورم «بياناتك» حتى تكتمل، ثم صفحة «حسابي» بملخص.
import React, { useState } from "react";
import { EGYPT_GOVERNORATES } from "@/lib/governorates";

const card = "rounded-2xl border border-[#E5E7EB] bg-white p-4";
const input = "mt-1 h-[46px] w-full rounded-[10px] border border-[#D9D9D9] bg-white px-3 text-[14px] outline-none focus:border-[#1D4ED8] read-only:bg-[#F6F7F9]";
const primary = "flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 text-[15px] font-bold text-white disabled:opacity-60";
const secondary = "flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[#D9D9D9] bg-white px-4 text-[15px] font-bold text-[#1F2937]";
const COMPLETION = ["firstName", "phone", "governorate", "city", "address", "birthdate"];
const STATUS = { fulfilled: "تم الشحن", shipped: "تم الشحن", prepared: "جاهز للشحن", delivered: "تم التسليم", returned: "مرتجع", cancelled: "ملغي" };
const statusLabel = (data) => STATUS[String(data["Fulfillment Status"] || "").toLowerCase()] || "قيد التجهيز";

function Field({ label, ...props }) {
  return <label className="block text-[13px] font-semibold">{label}<input {...props} className={input} /></label>;
}

// byPhone: الرقم مؤكَّد ومعروض مخفيًا، والإيميل يكتبه العميل، وقائمة طلباته تعرضها الصفحة.
export default function GoogleAccount({ initial, email, fallbackName = "", orders = [], logout, byPhone = false }) {
  const [values, setValues] = useState(initial);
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
      <div>
        {!byPhone && row("طلباتي", orders.length ? `${orders.length}` : "لا توجد", () => setShowOrders(!showOrders))}
        {showOrders && orders.map(({ id, data }) => (
          <details key={id} className="border-b border-[#EEE] bg-[#F9FAFB] px-3 py-2 text-[13px]">
            <summary className="flex min-h-[32px] cursor-pointer items-center justify-between gap-3">
              <span>طلب #{data["Order Number"] || id} · {statusLabel(data)}</span><span className="font-bold">{data.Total} ج.م</span>
            </summary>
            <ul className="mt-2 space-y-2">
              {(data.lineItems || []).map((item, index) => (
                <li key={index} className="flex items-center justify-between gap-3">
                  <span>{item.title || item.name} × {item.quantity || 1}</span>
                  {item.productId && <a className="shrink-0 py-2 text-[#1D4ED8] underline" href={`/products/${encodeURIComponent(item.productId)}`}>اطلبه مرة أخرى</a>}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[12px] text-[#6B7280]">الشحن: {data.Shipping || 0} ج.م</p>
          </details>
        ))}
        {row("عنواني", values.address ? values.governorate : "أضف عنوانك", () => setView("edit"))}
        {row("بياناتي", fullName, () => setView("edit"))}
        {!byPhone && <div className="flex min-h-[48px] items-center justify-between border-b border-[#EEE] text-[15px]"><span>الدخول بـ Google</span><span className="text-[13px] text-[#6B7280]">مربوط</span></div>}
        {row("رسائل العروض", values.offers === "yes" ? "واتساب" : "غير مفعّلة", () => setView("edit"))}
        <div className="pt-4">{logout}</div>
      </div>
    </div>
  );
}
