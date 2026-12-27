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
const STATUS = { fulfilled: "تم الشحن", shipped: "تم الشحن", prepared: "جاهز للشحن", delivered: "تم التسليم", returned: "مرتجع", cancelled: "ملغي" };
const statusLabel = (data) => STATUS[String(data["Fulfillment Status"] || "").toLowerCase()] || "قيد التجهيز";
const LINK_MESSAGES = {
  invalid_phone: "رقم الهاتف غير صحيح.",
  code_expired: "انتهت صلاحية الكود، اطلب كودًا جديدًا.",
  invalid_code: "الكود غير صحيح.",
  too_many_attempts: "تجاوزت عدد المحاولات، حاول بعد قليل.",
  resend_wait: "انتظر قليلًا قبل طلب كود جديد.",
  phone_linked_elsewhere: "هذا الرقم مرتبط بحساب Google آخر. سجّل الدخول بالرقم نفسه للوصول إليه.",
  phone_taken: "هذا الرقم مرتبط بحساب Google آخر بالفعل.",
  google_taken: "حساب Google هذا مرتبط برقم آخر بالفعل.",
  invalid_link: "تعذّر التحقق من الحسابين. أعد المحاولة.",
  link_from_phone_required: "الربط يبدأ من حساب رقم الهاتف.",
  signed_out: "انتهت الجلسة. سجّل الدخول من جديد.",
  link_failed: "تعذّر ربط الحسابين الآن، حاول مرة أخرى.",
  link_conflict: "تعذّر ربط الحسابين الآن، حاول مرة أخرى.",
  review_changed: "الأرقام اتغيرت بعد المراجعة. راجع الأرقام الجديدة ثم أكّد من جديد.",
  orders_unavailable: "تعذّر قراءة طلباتك الآن، فمش هنعرض المراجعة ولا نربط الحسابين. حاول بعد قليل.",
  link_state_unavailable: "تعذّر التحقق من حالة ربط الحسابين الآن، حدّث الصفحة وحاول بعد قليل.",
  link_unavailable: "تعذّر التحقق من حالة ربط الحسابين، فلم يُحفظ شيء. حاول مرة أخرى بعد قليل.",
  google_failed: "تعذّر تسجيل الدخول بـ Google، حاول مرة أخرى.",
  default: "تعذّر إتمام العملية، حاول مرة أخرى.",
};

// قائمة طلبات حساب جوجل بعد الربط: صف أقدم من إنشاء الحساب يظهر معتّمًا
// (تاريخ وإجمالي فقط، بلا رقم ولا حالة ولا منتجات)، والأحدث يظهر كاملًا.
import HideOrderButton from "./HideOrderButton";

export function GoogleOrders({ orders = [] }) {
  return orders.map((order) => (order.masked ? (
    <div key={order.id} className="flex justify-between border-b border-[#EEE] bg-[#F9FAFB] px-3 py-2 text-[13px]">
      <span>طلب سابق على حسابك{order.createdAtLabel ? ` · ${order.createdAtLabel}` : ""}</span>
      <span className="font-bold">{order.total} ج.م</span>
    </div>
  ) : (
    <details key={order.id} className="border-b border-[#EEE] bg-[#F9FAFB] px-3 py-2 text-[13px]">
      <summary className="flex min-h-[32px] cursor-pointer items-center justify-between gap-3">
        <span>طلب #{order.data["Order Number"] || order.id} · {statusLabel(order.data)}</span>
        <span className="font-bold">{order.data.Total} ج.م</span>
      </summary>
      <ul className="mt-2 space-y-2">
        {(order.data.lineItems || []).map((item, index) => (
          <li key={index} className="flex items-center justify-between gap-3">
            <span>{item.title || item.name} × {item.quantity || 1}</span>
            {item.productId && <a className="shrink-0 py-2 text-[#1D4ED8] underline" href={`/products/${encodeURIComponent(item.productId)}`}>اطلبه مرة أخرى</a>}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[12px] text-[#6B7280]">الشحن: {order.data.Shipping || 0} ج.م</p>
      <div className="mt-2"><HideOrderButton orderId={order.id} /></div>
    </details>
  )));
}

// طلبات الرقم المؤكد كما تظهر داخل بطاقة الحساب. مكوّن مستقل عشان يُختبر
// وحده: زر الإخفاء بيظهر لكل صف ظاهر، وما بيظهرش على صف معتّم (مفيش إثبات ملكية).
export function PhoneOrderRows({ orders = [] }) {
  return orders.map((order) => (
    <div key={order.id} className="border-b border-[#EEE] bg-[#F9FAFB] px-3 py-2 text-[13px]">
      <div className="flex justify-between">
        <span>{order.masked ? "طلب مرتبط برقمك المؤكد" : `طلب #${order.orderNumber}`}</span>
        <span className="font-bold">{order.total} ج.م</span>
      </div>
      {!order.masked && <div className="mt-1"><HideOrderButton orderId={order.id} /></div>}
    </div>
  ));
}

function Field({ label, ...props }) {
  return <label className="block text-[13px] font-semibold">{label}<input {...props} className={input} /></label>;
}

// byPhone: الرقم مؤكَّد ومعروض مخفيًا، والإيميل يكتبه العميل، وقائمة طلباته تعرضها الصفحة.
export default function GoogleAccount({ initial, email, fallbackName = "", orders = [], phoneOrders = [], hiddenOrders = [], link = { linked: false, phoneMasked: "" }, accountDateState = "ok", logout, byPhone = false }) {
  const [values, setValues] = useState(initial);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [linkReview, setLinkReview] = useState(null);
  const [linkCredential, setLinkCredential] = useState("");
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
      else if (result.error === "link_unavailable") setError(LINK_MESSAGES.link_unavailable);
      else setError(result.error === "invalid_fields" ? "يرجى التأكد من رقم الهاتف والبريد الإلكتروني." : "تعذّر الحفظ، يرجى المحاولة مرة أخرى.");
    } catch {
      setError("تعذّر الحفظ، يرجى المحاولة مرة أخرى.");
    }
    setBusy(false);
  }

  // خطوة المراجعة: توكن جوجل يثبت ملكية الحساب، والرد يعرض أرقام ما سيظهر فعلًا.
  async function reviewLink(credential) {
    setLinkError("");
    setLinkBusy(true);
    try {
      const response = await fetch("/api/account/link", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success && result.review) {
        setLinkReview({ ...result.review, email: result.email || "" });
        setLinkCredential(credential);
      } else {
        setLinkError(LINK_MESSAGES[result?.error] || LINK_MESSAGES.default);
      }
    } catch {
      setLinkError(LINK_MESSAGES.default);
    }
    setLinkBusy(false);
  }

  // التأكيد وحده هو اللي بينفّذ الربط.
  async function confirmLink() {
    if (!linkCredential) return;
    setLinkError("");
    setLinkBusy(true);
    try {
      const response = await fetch("/api/account/link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: linkCredential, confirm: true, expected: linkReview?.fingerprint || "" }) });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.success && result.linked) { window.location.reload(); return; }
      // الأرقام اتغيرت بين المراجعة والتأكيد: نعرض المراجعة الجديدة ونطلب تأكيدًا
      // جديدًا — ولا ربط على أرقام قديمة.
      if (result?.error === "review_changed" && result.review) {
        setLinkReview({ ...result.review, email: linkReview?.email || "" });
        setLinkError(LINK_MESSAGES.review_changed);
        setLinkBusy(false);
        return;
      }
      setLinkError(LINK_MESSAGES[result?.error] || LINK_MESSAGES.default);
    } catch {
      setLinkError(LINK_MESSAGES.default);
    }
    setLinkBusy(false);
  }

  // بدء الربط ممنوع لو حالة الربط مجهولة: الحالة الغلط هنا معناها كتابة في
  // الملف الغلط. اللوحة بتفتح على رسالة الخطأ بس.
  function openLinkPanel() {
    setLinkError(link.unavailable ? LINK_MESSAGES.link_state_unavailable : "");
    setLinkOpen(true);
  }

  if (view === "edit") {
    return (
      <form onSubmit={save} className="space-y-3">
        <div>
          <h1 className="text-[24px] font-bold">بياناتك</h1>
          <p className="mt-1 text-[14px] leading-7 text-[#545454]">تكتبها مرة واحدة، وتُملأ تلقائيًا في كل طلب.</p>
        </div>
        {/* الحالة المجهولة بتظهر هنا كمان: الفورم هو أول شاشة لما الملف ما يتقراش. */}
        {link.unavailable && (
          <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">
            {LINK_MESSAGES.link_state_unavailable}
          </p>
        )}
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

  // بطاقة «آخر طلب»: أول طلب صالح للعرض، وإلا أول صف معتّم (تاريخ وإجمالي).
  // كانت `orders[0]` بلا حماية، فصف معتّم أول كان يقرأ `last.data` ويعطّل الواجهة.
  const last = orders.find((order) => !order.masked) || orders[0];
  // disabled: سطر للعرض فقط — بلا زر ولا مسار يبدأ أي إجراء (حالة الربط المجهولة).
  const row = (label, hint, onClick, { disabled = false } = {}) => (disabled ? (
    <div className="flex min-h-[48px] w-full items-center justify-between gap-3 border-b border-[#EEE] text-[15px]">
      <span>{label}</span><span className="text-[13px] text-[#6B7280]">{hint}</span>
    </div>
  ) : (
    <button type="button" onClick={onClick} className="flex min-h-[48px] w-full items-center justify-between gap-3 border-b border-[#EEE] text-[15px]">
      <span>{label}</span><span className="text-[13px] text-[#6B7280]">{hint}</span>
    </button>
  ));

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
          {last.masked ? (
            <>
              <div className="flex justify-between text-[14px]"><b>طلب سابق على حسابك</b><span className="font-bold text-[#166534]">{last.createdAtLabel || ""}</span></div>
              <p className="mt-1 text-[13px] text-[#545454]">{last.total} ج.م</p>
            </>
          ) : (
            <>
              <div className="flex justify-between text-[14px]"><b>طلب #{last.data["Order Number"] || last.id}</b><span className="font-bold text-[#166534]">{statusLabel(last.data)}</span></div>
              <p className="mt-1 text-[13px] text-[#545454]">{(last.data.lineItems || []).map((item) => item.title || item.name).filter(Boolean).join("، ")} · {last.data.Total} ج.م</p>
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
      {(linkOpen || link.unavailable) && (
        <div className={`${card} space-y-3`}>
          {link.unavailable ? (
            <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">
              {LINK_MESSAGES.link_state_unavailable}
            </p>
          ) : link.linked ? (
            <>
              <p className="text-[14px] leading-7 text-[#545454]">
                {byPhone
                  ? "حسابك مرتبط بحساب Google، وتظهر طلبات الحسابين معًا في هذه الصفحة."
                  : `رقم الهاتف المؤكد ${link.phoneMasked} مرتبط بحسابك، وتظهر طلباته هنا.`}
              </p>
              <button type="button" onClick={() => setLinkOpen(false)} className={secondary}>إغلاق</button>
            </>
          ) : !byPhone ? (
            <>
              <p className="text-[14px] leading-7 text-[#545454]">
                الربط يبدأ من حساب رقم الهاتف: ادخل برقمك أولًا، وبعدها اربط حساب Google من هناك.
              </p>
              <button type="button" onClick={() => setLinkOpen(false)} className={secondary}>إغلاق</button>
            </>
          ) : linkReview ? (
            <>
              <p className="text-[14px] leading-7 text-[#545454]">
                راجع قبل التأكيد. دي الأرقام اللي هتظهر في قائمة طلباتك بعد الربط.
              </p>
              {linkReview.googleMasked > 0 && (
                <p className="text-[12px] leading-6 text-[#8A8078]">
                  قد تظهر بعض طلبات حساب Google التي كانت متاحة للعرض قبل الربط مخفيةً جزئيًا بعده؛ لأنها سُجّلت قبل إنشاء حسابك باستخدام رقم الهاتف.
                </p>
              )}
              <dl className="divide-y divide-[#EEE] rounded-xl border border-[#E5E7EB] text-[13px]">
                <div className="flex justify-between px-3 py-2">
                  <dt>طلبات حساب الرقم</dt>
                  <dd className="font-bold">
                    {linkReview.phoneOrders}{linkReview.phoneMasked ? ` — منها ${linkReview.phoneMasked} معتمة` : ""}
                  </dd>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <dt>طلبات حساب Google{linkReview.email ? ` (${linkReview.email})` : ""}</dt>
                  <dd className="font-bold">
                    {linkReview.googleOrders}{linkReview.googleMasked ? ` — منها ${linkReview.googleMasked} معتمة` : ""}
                  </dd>
                </div>
                <div className="flex justify-between px-3 py-2"><dt>طلبات مكرّرة في الحسابين</dt><dd className="font-bold">{linkReview.duplicates}</dd></div>
                <div className="flex justify-between bg-[#F9FAFB] px-3 py-2"><dt className="font-bold">الإجمالي بعد الربط</dt><dd className="font-bold">{linkReview.total}</dd></div>
              </dl>
              {(linkReview.phoneMasked > 0 || linkReview.googleMasked > 0) && (
                <p className="text-[12px] leading-6 text-[#8A8078]">
                  الطلبات المعتمة هي اللي سبقت إنشاء حسابك: تظهر بتاريخها وإجماليها، بلا رقم طلب ولا حالة، وتبقى كذلك بعد الربط.
                </p>
              )}
              {linkReview.capped && (
                <p className="text-[12px] leading-6 text-[#8A8078]">
                  الحساب فيه طلبات أكثر من ٢٠٠ في آخر ستة أشهر: الأرقام فوق محسوبة على أول ٢٠٠ طلب، والزيادة مش داخلة في العدّ.
                </p>
              )}
              {linkError && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{linkError}</p>}
              <button type="button" onClick={confirmLink} disabled={linkBusy} className={primary}>
                {linkBusy ? "جارٍ الربط…" : "تأكيد الربط"}
              </button>
              <button type="button" disabled={linkBusy} onClick={() => { setLinkReview(null); setLinkCredential(""); }} className={secondary}>إلغاء</button>
            </>
          ) : (
            <>
              <p className="text-[14px] leading-7 text-[#545454]">
                اربط حسابك بحساب Google لتظهر طلبات الحسابين في مكان واحد. مش هيتغيّر أي شيء قبل ما تأكّد.
              </p>
              {linkError && <p role="alert" className="rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">{linkError}</p>}
              <GoogleSignInButton onCredential={reviewLink} />
              <button type="button" onClick={() => setLinkOpen(false)} className={secondary}>إلغاء</button>
            </>
          )}
        </div>
      )}
      <div>
        {accountDateState !== "ok" && orders.length + phoneOrders.length > 0 && (
          <p role="alert" className="mb-3 rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">
            تعذّر التحقّق من تاريخ إنشاء حسابك؛ لذلك لن نعرض تفاصيل الطلبات إلى حين التحقّق منه.
          </p>
        )}
        {!byPhone && row("طلباتي", orders.length + phoneOrders.length ? `${orders.length + phoneOrders.length}` : "لا توجد", () => setShowOrders(!showOrders))}
        {showOrders && <GoogleOrders orders={orders} />}
        {hiddenOrders.length > 0 && (
          <details className="mt-3 rounded-xl border border-[#E8E4DF] bg-white">
            <summary className="cursor-pointer px-3 py-2 text-[13px] font-bold text-[#1F2937]">
              الطلبات المخفية ({hiddenOrders.length})
            </summary>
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
        {showOrders && <PhoneOrderRows orders={phoneOrders} />}
        {row("عنواني", values.address ? values.governorate : "أضف عنوانك", () => setView("edit"))}
        {row("بياناتي", fullName, () => setView("edit"))}
        {byPhone
          ? row("ربط حساب Google", link.unavailable ? "تعذّر التحقق" : link.linked ? "مربوط" : "غير مربوط", openLinkPanel, { disabled: Boolean(link.unavailable) })
          : row("رقم الهاتف المؤكد", link.unavailable ? "تعذّر التحقق" : link.linked ? link.phoneMasked : "غير مربوط", openLinkPanel, { disabled: Boolean(link.unavailable) })}
        {row("رسائل العروض", values.offers === "yes" ? "واتساب" : "غير مفعّلة", () => setView("edit"))}
        <div className="pt-4">{logout}</div>
      </div>
    </div>
  );
}
