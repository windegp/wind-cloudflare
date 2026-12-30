"use client";

// ============================================
// 👤 تبويب الملف الشخصي — مطابق لموكاب المالك
// ============================================
//
// بطاقة الملف (الاسم، البريد، الهاتف) وزر تعديل يفتح شيت: الاسم الأول
// واسم العائلة، والجنس (اختياري)، وتاريخ الميلاد (اختياري) بقوائم يوم/شهر/سنة.
// ثم العناوين، ثم تفضيلات التسويق، ثم تسجيل الخروج، ثم تسجيل الخروج من كل
// الأجهزة (بتأكيد ثانٍ في مكانه).
//
// حدود معروفة ومعلنة في الواجهة نفسها، لا مخفية:
//   • الحفظ رايح لـ PUT /api/account/profile، وهو المصدر الرسمي للبيانات.
//   • العنوان في النموذج الحالي عنوان واحد لكل حساب، فالشيت بيحرّر العنوان
//     ده؛ تعدد العناوين محتاج مخزن جديد (مش في المرحلة دي).
//   • تغيير البريد الإلكتروني بيتحقق منه في مسار منفصل؛ الخانة هنا للعرض
//     ومعاها التنبيه، والزرار مش بيدّعي إنه بيغيّر حاجة.
//   • تفضيلات التسويق المتاحة فعلاً في البيانات هي رسائل واتساب (حقل offers).

import React, { useEffect, useState } from "react";
import { headerPhoneAfterSave, headerPhoneInitial, phoneLocal, phoneStored } from "@/app/account/headerPhone";
import Icon from "./icons";
import { addressLine as lineOf, cleanAddressList, defaultAddress, removeAddress, setDefaultAddress, upsertAddress } from "@/lib/accountAddresses";
import LogoutButton from "@/components/account/LogoutButton";
import RevokeAllSessionsButton from "./RevokeAllSessionsButton";
import AreaSuggestions, { AreaConfirmButton } from "@/components/checkout/AreaSuggestions";
import { useCityGovernoratePicker } from "@/components/checkout/useCityGovernoratePicker";

const FIELD = "mt-1 block h-12 w-full rounded-xl border border-[#E8E8E8] bg-white px-4 text-[15px] text-[#111] outline-none focus:border-[#111]";
const PRIMARY = "mt-2 flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[#111] bg-[#111] px-4 text-[15px] font-semibold text-white disabled:opacity-60";
const SECONDARY = "mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-4 text-[15px] font-semibold text-[#111]";

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const GOVERNORATES = ["القاهرة", "الجيزة", "الإسكندرية", "6 أكتوبر", "القليوبية", "الدقهلية", "الشرقية", "الغربية", "المنوفية", "البحيرة", "كفر الشيخ", "دمياط", "بورسعيد", "الإسماعيلية", "السويس", "شمال سيناء", "جنوب سيناء", "الفيوم", "بني سويف", "المنيا", "أسيوط", "سوهاج", "قنا", "الأقصر", "أسوان", "البحر الأحمر", "الوادي الجديد", "مطروح"];
const COUNTRIES = ["مصر", "السعودية", "الإمارات"];

// قنوات التسويق المعروضة: الاتنين بيتخزّنوا فعليًا في إضافات الملف.
const MARKETING_ROWS = [
  { key: "email", label: "عروض البريد الإلكتروني", icon: "mail" },
  { key: "whatsapp", label: "عروض واتساب", icon: "phone" },
];

/** «YYYY-MM-DD» من ثلاث قوائم، أو فراغ لو أي جزء ناقص. */
export function joinBirthdate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!y || !m || !d) return "";
  if (m < 1 || m > 12 || d < 1 || d > 31) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** تفكيك تاريخ محفوظ لثلاث قوائم؛ أي قيمة غير صالحة ترجع فراغًا. */
export function splitBirthdate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return { year: "", month: "", day: "" };
  return { year: match[1], month: String(Number(match[2])), day: String(Number(match[3])) };
}

function fullName(first, last) {
  return [String(first || "").trim(), String(last || "").trim()].filter(Boolean).join(" ");
}

function Sheet({ open, title, onClose, children }) {
  // الخلفية ما بتتسكرولش والشيت مفتوح، وبترجع لحالتها أول ما يتقفل.
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[92vh] w-full max-w-[430px] overflow-auto rounded-t-3xl bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[17px] font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="grid h-11 w-11 place-items-center rounded-full bg-[#F6F6F6]">
            <Icon name="x" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function ProfileTab({ initial = {}, email = "", phone = "", addresses: savedAddresses = [], marketing: savedMarketing = null, emailChangeable = true, initialSheet = "", logout = null }) {
  const [profile, setProfile] = useState(initial);
  const [addresses, setAddresses] = useState(() => cleanAddressList(savedAddresses));
  const [marketing, setMarketing] = useState(() => ({ email: "no", whatsapp: "no", ...(savedMarketing || {}) }));
  const [editingAddress, setEditingAddress] = useState(null);
  const [draft, setDraft] = useState({});
  const [deleteId, setDeleteId] = useState("");
  const [emailChange, setEmailChange] = useState({ step: "enter", email: "", code: "", busy: false, error: "" });
  const [sheet, setSheet] = useState(String(initialSheet || ""));
  const [busy, setBusy] = useState(false);
  // رقم الرأس: كان بياخد الـprop من السيرفر، فبعد الحفظ يفضل القديم لحد
  // إعادة تحميل الصفحة. بقى حالة محلية بتتحدث بعد نجاح الحفظ، بلا قراءة تانية.
  const [shownPhone, setShownPhone] = useState(headerPhoneInitial(phone));
  const [message, setMessage] = useState({ kind: "", text: "" });

  // اقتراحات المنطقة في عنوان الحساب: نفس حقل الشيك آوت (نفس المسار العام
  // ونفس الاشتقاق). اختيار منطقة بيكتب اسمها ويحدد محافظتها. لو النداء فشل
  // أو مفيش نتائج، الحقل يفضل نص حر عادي والحفظ ما يتأثرش.
  const addressSearch = useCityGovernoratePicker({
    city: draft.city || "",
    governorate: draft.governorate || "",
    onCityChange: (value) => setDraft((current) => ({ ...current, city: value })),
    onGovernorateChange: (value) => setDraft((current) => ({ ...current, governorate: value })),
  });

  const birth = splitBirthdate(profile.birthdate);

  async function save(fields) {
    setBusy(true);
    setMessage({ kind: "", text: "" });
    try {
      const response = await fetch("/api/account/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...profile, ...fields }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error("failed");
      setProfile((current) => ({ ...current, ...fields }));
      if (fields && Object.hasOwn(fields, "phone")) {
        setShownPhone(headerPhoneAfterSave(phone, fields.phone));
      }
      setSheet("");
      setMessage({ kind: "ok", text: "تم الحفظ." });
    } catch {
      setMessage({ kind: "error", text: "تعذّر الحفظ الآن. يُرجى المحاولة بعد قليل." });
    } finally {
      setBusy(false);
    }
  }

  function submitProfile(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save({
      firstName: String(form.get("firstName") || "").trim(),
      lastName: String(form.get("lastName") || "").trim(),
      gender: String(form.get("gender") || ""),
      birthdate: joinBirthdate(form.get("year"), form.get("month"), form.get("day")),
    });
  }

  async function persistExtras(nextAddresses, nextMarketing) {
    setBusy(true);
    setMessage({ kind: "", text: "" });
    try {
      const response = await fetch("/api/account/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        // حقل العروض القديم (offers) بيفضل مرآة لقناة واتساب، عشان كل اللي
        // بيقرأه اليوم (إرسال الحملات) يفضل شايف نفس القرار.
        body: JSON.stringify({ ...profile, offers: nextMarketing.whatsapp, addresses: nextAddresses, marketing: nextMarketing }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error("failed");
      setAddresses(cleanAddressList(body.addresses || nextAddresses));
      if (body.marketing) setMarketing({ email: "no", whatsapp: "no", ...body.marketing });
      setProfile((current) => ({ ...current, offers: nextMarketing.whatsapp }));
      setMessage({ kind: "ok", text: "تم الحفظ." });
      return true;
    } catch {
      setMessage({ kind: "error", text: "تعذّر الحفظ الآن. يُرجى المحاولة بعد قليل." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openAddressSheet(row) {
    // حالة "الاختيار" من فتحة سابقة ما تتسرّبش للصف الجديد.
    addressSearch.resetPick();
    setDeleteId("");
    setEditingAddress(row || {});
    setDraft({
      country: row?.country || "مصر",
      firstName: row?.firstName || "",
      lastName: row?.lastName || "",
      address: row?.address || "",
      apartment: row?.apartment || "",
      city: row?.city || "",
      governorate: row?.governorate || "",
      postalCode: row?.postalCode || "",
      phone: phoneLocal(row?.phone || ""),
    });
    setSheet("address");
  }

  // الحفظ بيتفعّل لما الحقول المطلوبة تبقى سليمة: العنوان والمدينة والمحافظة
  // ورقم موبايل مصري من عشرة أرقام بعد +20.
  const draftValid = Boolean(
    String(draft.address || "").trim() &&
    String(draft.city || "").trim() &&
    String(draft.governorate || "").trim() &&
    String(draft.phone || "").replace(/\D/g, "").length === 10
  );

  async function submitAddress(event) {
    event.preventDefault();
    if (!draftValid) return;
    const result = upsertAddress(addresses, {
      id: editingAddress?.id || "",
      ...draft,
      phone: phoneStored(draft.phone),
      isDefault: editingAddress?.isDefault === true || addresses.length === 0,
    });
    if (!result.ok) {
      setMessage({ kind: "error", text: result.error === "too_many_addresses" ? "الحد الأقصى خمسة عناوين." : "راجع بيانات العنوان." });
      return;
    }
    if (await persistExtras(result.addresses, marketing)) setSheet("");
  }

  const EMAIL_ERRORS = {
    invalid_email: "البريد الإلكتروني غير صحيح.",
    email_in_use: "البريد ده مستخدم بالفعل في حساب تاني.",
    same_email: "ده نفس بريدك الحالي.",
    send_failed: "تعذّر إرسال الكود الآن. يُرجى المحاولة بعد قليل.",
    resend_wait: "يمكنك طلب كود جديد بعد قليل.",
    invalid_code: "الكود غير صحيح.",
    code_expired: "انتهت صلاحية الكود. اطلب كودًا جديدًا.",
    too_many_attempts: "محاولات كثيرة. اطلب كودًا جديدًا.",
    google_email_fixed: "بريد حساب Google يتغيّر من Google نفسه.",
    signed_out: "انتهت جلستك. سجّل الدخول من جديد.",
    default: "تعذّر إتمام العملية، حاول مرة أخرى.",
  };

  async function requestEmailCode(event) {
    event.preventDefault();
    const wanted = String(emailChange.email || "").trim().toLowerCase();
    if (!wanted) { setEmailChange((c) => ({ ...c, error: EMAIL_ERRORS.invalid_email })); return; }
    setEmailChange((c) => ({ ...c, busy: true, error: "" }));
    try {
      const response = await fetch("/api/account/email/change/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: wanted }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.error || "default");
      setEmailChange((c) => ({ ...c, step: "code", busy: false, error: "" }));
    } catch (error) {
      const code = String(error?.message || "default");
      setEmailChange((c) => ({ ...c, busy: false, error: EMAIL_ERRORS[code] || EMAIL_ERRORS.default }));
    }
  }

  async function confirmEmailCode(event) {
    event.preventDefault();
    setEmailChange((c) => ({ ...c, busy: true, error: "" }));
    try {
      const response = await fetch("/api/account/email/change/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailChange.email, code: emailChange.code }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.error || "default");
      setEmailChange((c) => ({ ...c, step: "done", busy: false, error: "" }));
    } catch (error) {
      const code = String(error?.message || "default");
      setEmailChange((c) => ({ ...c, busy: false, error: EMAIL_ERRORS[code] || EMAIL_ERRORS.default }));
    }
  }

  const name = fullName(profile.firstName, profile.lastName);

  return (
    <div>
      <div className="mt-4 rounded-2xl border border-[#E8E8E8] p-4">
        <div className="flex items-center justify-between gap-2">
          <b className="text-[18px]">{name || "—"}</b>
          <button type="button" onClick={() => setSheet("edit")} className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[14px] underline">
            تعديل
            <Icon name="pen" />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[14px]">
          <Icon name="mail" />
          <span dir="ltr" className="inline-block">{email || profile.email || "—"}</span>
        </div>
        {shownPhone ? (
          <div className="mt-2 flex items-center gap-2 text-[14px]">
            <Icon name="phone" />
            <span dir="ltr" className="inline-block">{shownPhone}</span>
          </div>
        ) : null}
      </div>

      {message.text ? (
        <p role={message.kind === "error" ? "alert" : "status"}
          className={`mt-4 rounded-xl px-4 py-3 text-[13px] font-bold ${message.kind === "error" ? "bg-[#FBEDED] text-[#B23B3B]" : "bg-[#ECFDF3] text-[#166534]"}`}>
          {message.text}
        </p>
      ) : null}

      <div className="mt-6 flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-bold">العناوين</h2>
        <button
          type="button"
          onClick={() => openAddressSheet(null)}
          className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[14px] underline"
        >
          إضافة
          <Icon name="plus" />
        </button>
      </div>

      {addresses.length === 0 ? (
        <div className="mt-2 rounded-2xl border border-[#E8E8E8] p-4">
          <p className="text-[14px] text-[#666]">لا يوجد عنوان محفوظ بعد.</p>
        </div>
      ) : (
        addresses.map((row) => (
          <div key={row.id} className="mt-2 rounded-2xl border border-[#E8E8E8] p-4">
            <div className="flex items-center justify-between gap-2">
              <b>{fullName(row.firstName, row.lastName) || name || "—"}</b>
              {row.isDefault ? (
                <span className="rounded-2xl bg-[#F6F6F6] px-3 py-1 text-[12px] font-bold">الافتراضي</span>
              ) : null}
            </div>
            <div className="mt-2 flex items-center gap-2 text-[13px] text-[#666]">
              <Icon name="pin" />
              <span>{lineOf(row)}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px]">
              <button type="button" onClick={() => openAddressSheet(row)} className="inline-flex min-h-[44px] items-center gap-1 underline">
                تعديل
                <Icon name="pen" />
              </button>
              {!row.isDefault ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => persistExtras(setDefaultAddress(addresses, row.id).addresses, marketing)}
                  className="min-h-[44px] underline"
                >
                  اجعله افتراضيًا
                </button>
              ) : null}
              {addresses.length > 1 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (deleteId !== row.id) { setDeleteId(row.id); return; }
                    setDeleteId("");
                    persistExtras(removeAddress(addresses, row.id).addresses, marketing);
                  }}
                  className="min-h-[44px] text-[#B23B3B] underline"
                >
                  {deleteId === row.id ? "اضغط مرة أخرى لتأكيد الحذف" : "حذف"}
                </button>
              ) : null}
            </div>
          </div>
        ))
      )}

      <h2 className="mt-6 text-[17px] font-bold">تفضيلات التسويق</h2>
      <div className="mt-2 rounded-2xl border border-[#E8E8E8] p-4">
        {MARKETING_ROWS.map((channel, index) => {
          const on = marketing[channel.key] === "yes";
          return (
            <div key={channel.key} className={`flex items-center justify-between gap-2 ${index > 0 ? "mt-3 border-t border-[#F0F0F0] pt-3" : ""}`}>
              <span className="flex items-center gap-2 text-[14px]">
                <Icon name={channel.icon} />
                {channel.label}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={channel.label}
                disabled={busy}
                onClick={() => persistExtras(addresses, { ...marketing, [channel.key]: on ? "no" : "yes" })}
                className={`flex h-7 w-12 rounded-2xl p-1 ${on ? "justify-end bg-[#111]" : "bg-[#E8E8E8]"}`}
              >
                <span className="h-5 w-5 rounded-full bg-white shadow" />
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-8">{logout || <LogoutButton />}</div>
      <div className="mt-3 text-center">
        <RevokeAllSessionsButton />
      </div>

      <Sheet open={sheet === "edit"} title="تعديل الملف الشخصي" onClose={() => setSheet("")}>
        <form onSubmit={submitProfile}>
          <div className="grid grid-cols-2 gap-2">
            <label className="mt-2 block text-[13px] font-medium">
              الاسم الأول
              <input name="firstName" defaultValue={profile.firstName || ""} className={FIELD} required />
            </label>
            <label className="mt-2 block text-[13px] font-medium">
              اسم العائلة
              <input name="lastName" defaultValue={profile.lastName || ""} className={FIELD} />
            </label>
          </div>
          <label className="mt-2 block text-[13px] font-medium">
            الجنس (اختياري)
            <select name="gender" defaultValue={profile.gender || ""} className={FIELD}>
              <option value="">اختر</option>
              <option value="male">ذكر</option>
              <option value="female">أنثى</option>
            </select>
          </label>
          <div className="mt-2 block text-[13px] font-medium">
            تاريخ الميلاد (اختياري)
            <div className="grid grid-cols-3 gap-2">
              <label className="block text-[12px] font-normal">
                اليوم
                <select name="day" defaultValue={birth.day} className={FIELD}>
                  <option value="">—</option>
                  {Array.from({ length: 31 }, (_, index) => String(index + 1)).map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px] font-normal">
                الشهر
                <select name="month" defaultValue={birth.month} className={FIELD}>
                  <option value="">—</option>
                  {MONTHS.map((label, index) => (
                    <option key={label} value={String(index + 1)}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px] font-normal">
                السنة
                <select name="year" defaultValue={birth.year} className={FIELD}>
                  <option value="">—</option>
                  {Array.from({ length: 71 }, (_, index) => String(2010 - index)).map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          {/* إفصاح مختصر تحت الحقلين: البيانات دي بتتستخدم في تحسين الإعلانات. */}
          <p className="mt-2 text-[12px] text-[#666]">يُستخدم لتحسين الإعلانات، وهو اختياري.</p>
          <label className="mt-2 block text-[13px] font-medium">
            البريد الإلكتروني
            <input value={email || profile.email || ""} readOnly dir="ltr" className={FIELD} />
          </label>
          <p className="mt-1 text-[12px] leading-6 text-[#666]">تغيير البريد الإلكتروني يتطلب التحقق منه.</p>
          {emailChangeable ? (
            <button
              type="button"
              onClick={() => { setEmailChange({ step: "enter", email: "", code: "", busy: false, error: "" }); setSheet("email"); }}
              className={SECONDARY}
            >
              تغيير البريد الإلكتروني
              <Icon name="mail" />
            </button>
          ) : null}
          <button type="submit" disabled={busy} className={PRIMARY}>{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
        </form>
      </Sheet>

      <Sheet open={sheet === "address"} title={editingAddress?.id ? "تعديل العنوان" : "إضافة عنوان"} onClose={() => setSheet("")}>
        <form onSubmit={submitAddress}>
          <div className="grid grid-cols-2 gap-2">
            <label className="mt-2 block text-[13px] font-medium">
              الاسم الأول
              <input value={draft.firstName || ""} onChange={(event) => setDraft((c) => ({ ...c, firstName: event.target.value }))} className={FIELD} />
            </label>
            <label className="mt-2 block text-[13px] font-medium">
              اسم العائلة
              <input value={draft.lastName || ""} onChange={(event) => setDraft((c) => ({ ...c, lastName: event.target.value }))} className={FIELD} />
            </label>
          </div>
          <label className="mt-2 block text-[13px] font-medium">
            الدولة/المنطقة
            <select value={draft.country || "مصر"} onChange={(event) => setDraft((c) => ({ ...c, country: event.target.value }))} className={FIELD}>
              {COUNTRIES.map((country) => <option key={country} value={country}>{country}</option>)}
            </select>
          </label>
          <label className="mt-2 block text-[13px] font-medium">
            العنوان
            <input value={draft.address || ""} onChange={(event) => setDraft((c) => ({ ...c, address: event.target.value }))} className={FIELD} required />
          </label>
          <label className="mt-2 block text-[13px] font-medium">
            الشقة/الجناح (اختياري)
            <input value={draft.apartment || ""} onChange={(event) => setDraft((c) => ({ ...c, apartment: event.target.value }))} className={FIELD} />
          </label>
          <div className="mt-2 block text-[13px] font-medium">
            <span>المدينة / المنطقة</span>
            {/* الـref على حاوية فيها الحقل والعلامة والقايمة: لمسة على اقتراح
                لازم تتحسب "جوه" الحقل، وإلا القايمة بتتقفل قبل ما اللمسة توصل. */}
            <div className="relative" ref={addressSearch.containerRef}>
              <input
                value={draft.city || ""}
                aria-label="المدينة / المنطقة"
                placeholder="اكتب المنطقة أو اختار من القايمة"
                className={`${FIELD} pl-12`}
                {...addressSearch.inputProps}
              />
              <AreaConfirmButton {...addressSearch.confirmProps} />
              <AreaSuggestions {...addressSearch.panelProps} inline selectedGovernorate={draft.governorate || ""} />
            </div>
            {addressSearch.note ? (
              <p role="status" className="mt-1 text-[12px] font-medium text-amber-700">{addressSearch.note}</p>
            ) : null}
          </div>
          <label className="mt-2 block text-[13px] font-medium">
            المحافظة
            <select value={draft.governorate || ""} onChange={(event) => addressSearch.changeGovernorate(event.target.value)} className={FIELD}>
              <option value="">اختر</option>
              {GOVERNORATES.map((governorate) => (
                <option key={governorate} value={governorate}>{governorate}</option>
              ))}
              {draft.governorate && !GOVERNORATES.includes(draft.governorate) ? (
                <option value={draft.governorate}>{draft.governorate}</option>
              ) : null}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="mt-2 block text-[13px] font-medium">
              الرمز البريدي
              <input value={draft.postalCode || ""} onChange={(event) => setDraft((c) => ({ ...c, postalCode: event.target.value }))} dir="ltr" inputMode="numeric" className={FIELD} />
            </label>
            <label className="mt-2 block text-[13px] font-medium">
              الهاتف
              {/* العلم و+20 جوّه الخانة، والرقم المحلي لوحده بعدهم. */}
              <span className="mt-1 flex h-12 items-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-3">
                <span className="flex items-center gap-1 border-l border-[#EEE] pl-2 text-[15px]">
                  {/* علم مصر مرسوم، مش إيموجي: الإيموجي بيطلع مربعات على أجهزة
                      مفيهاش خط رموز، والعلم لازم يبان في كل الأحوال. */}
                  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true" focusable="false" className="shrink-0 rounded-[2px]">
                    <rect width="20" height="14" fill="#fff" />
                    <rect width="20" height="4.67" y="0" fill="#CE1126" />
                    <rect width="20" height="4.67" y="9.33" fill="#111" />
                    <circle cx="10" cy="7" r="1.5" fill="#C09300" />
                  </svg>
                  <span dir="ltr">+20</span>
                </span>
                <input
                  value={draft.phone || ""}
                  onChange={(event) => setDraft((c) => ({ ...c, phone: String(event.target.value).replace(/\D/g, "").slice(0, 10) }))}
                  dir="ltr"
                  inputMode="tel"
                  autoComplete="tel-national"
                  aria-label="رقم الهاتف"
                  className="h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] text-[#111] outline-none"
                />
              </span>
            </label>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <button type="button" onClick={() => setSheet("")} className="min-h-[44px] px-2 text-[15px] text-[#111] underline">
              إلغاء
            </button>
            <button type="submit" disabled={busy || !draftValid} className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-[#111] bg-[#111] px-4 text-[15px] font-semibold text-white disabled:opacity-40">
              {busy ? "جارٍ الحفظ…" : "حفظ"}
            </button>
          </div>
        </form>
      </Sheet>
      <Sheet open={sheet === "email"} title="تغيير البريد الإلكتروني" onClose={() => setSheet("")}>
        {emailChange.step === "done" ? (
          <div>
            <p role="status" className="mt-3 rounded-xl bg-[#ECFDF3] px-4 py-3 text-[13px] font-bold text-[#166534]">
              تم تغيير بريد حسابك إلى {emailChange.email}.
            </p>
            <p className="mt-2 text-[13px] leading-7 text-[#666]">
              انتهت جلساتك على كل الأجهزة بعد التغيير. سجّل الدخول من جديد بالبريد الجديد والكود اللي هيوصلك عليه.
            </p>
            <a href="/account" className={PRIMARY}>الدخول بالبريد الجديد</a>
          </div>
        ) : emailChange.step === "code" ? (
          <form onSubmit={confirmEmailCode}>
            <p className="mt-2 text-[13px] leading-7 text-[#666]">
              أرسلنا كودًا من ستة أرقام إلى <span dir="ltr" className="inline-block font-semibold text-[#111]">{emailChange.email}</span>
            </p>
            <label className="mt-2 block text-[13px] font-medium">
              كود التحقق
              <input
                value={emailChange.code}
                onChange={(event) => setEmailChange((c) => ({ ...c, code: event.target.value.replace(/[^0-9٠-٩]/g, "").slice(0, 6) }))}
                dir="ltr"
                inputMode="numeric"
                autoComplete="one-time-code"
                className={FIELD}
                required
              />
            </label>
            <button type="submit" disabled={emailChange.busy} className={PRIMARY}>
              {emailChange.busy ? "جارٍ التحقق…" : "تأكيد التغيير"}
            </button>
            <button type="button" onClick={() => setEmailChange((c) => ({ ...c, step: "enter", code: "", error: "" }))} className={SECONDARY}>
              تغيير البريد المكتوب
            </button>
          </form>
        ) : (
          <form onSubmit={requestEmailCode}>
            <p className="mt-2 text-[13px] leading-7 text-[#666]">
              اكتب البريد الجديد، وهنبعت له كودًا من ستة أرقام. البريد ما بيتغيّرش غير بعد ما الكود يتأكد.
            </p>
            <label className="mt-2 block text-[13px] font-medium">
              البريد الإلكتروني الجديد
              <input
                value={emailChange.email}
                onChange={(event) => setEmailChange((c) => ({ ...c, email: event.target.value.trim() }))}
                dir="ltr"
                inputMode="email"
                autoComplete="email"
                className={FIELD}
                required
              />
            </label>
            <button type="submit" disabled={emailChange.busy} className={PRIMARY}>
              {emailChange.busy ? "جارٍ الإرسال…" : "إرسال الرمز"}
            </button>
          </form>
        )}
        {emailChange.error ? (
          <p role="alert" className="mt-3 rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">
            {emailChange.error}
          </p>
        ) : null}
      </Sheet>
    </div>
  );
}
