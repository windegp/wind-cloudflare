"use client";

import { useState } from "react";
import { EGYPT_GOVERNORATES } from "@/lib/governorates";

const FIELDS = [
  ["firstName", "الاسم الأول", "given-name"], ["lastName", "اسم العائلة", "family-name"],
  ["phone", "رقم الموبايل", "tel"], ["city", "المدينة / المنطقة", "address-level2"],
  ["address", "العنوان بالتفصيل", "street-address"], ["landmark", "علامة مميزة (اختياري)", "off"],
];
const inputClass = "mt-1 w-full rounded-xl border border-[#E0E0E0] bg-white px-4 py-3 text-[15px] outline-none focus:border-[#111]";

export default function ProfileForm({ initial }) {
  const [values, setValues] = useState(initial);
  const [status, setStatus] = useState("");
  const set = (event) => { setValues({ ...values, [event.target.name]: event.target.value }); setStatus(""); };

  async function save(event) {
    event.preventDefault();
    setStatus("جارٍ الحفظ…");
    try {
      const response = await fetch("/api/account/profile", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const result = await response.json().catch(() => ({}));
      setStatus(response.ok ? "تم الحفظ. هنملاها لك في طلبك الجاي."
        : result.error === "invalid_phone" ? "اكتب رقم موبايل صحيح من ١١ رقم." : "تعذر الحفظ، حاول مرة أخرى.");
    } catch {
      setStatus("تعذر الحفظ، حاول مرة أخرى.");
    }
  }

  return (
    <form onSubmit={save} className="mt-6 space-y-3 rounded-2xl border border-[#E8E4DF] bg-white p-5">
      <h2 className="font-semibold text-[#1A1A1A]">بياناتي</h2>
      {FIELDS.map(([name, label, auto]) => (
        <label key={name} className="block text-[13px] font-bold text-[#111]">{label}
          <input name={name} autoComplete={auto} value={values[name] || ""} onChange={set} className={inputClass} />
        </label>
      ))}
      <label className="block text-[13px] font-bold text-[#111]">المحافظة
        <select name="governorate" value={values.governorate || ""} onChange={set} className={inputClass}>
          <option value="">اختر المحافظة</option>
          {EGYPT_GOVERNORATES.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      </label>
      <button type="submit" className="w-full rounded-xl bg-[#111] px-4 py-3 text-[14px] font-black text-white">حفظ بياناتي</button>
      <p role="status" className="text-[13px] text-[#545454]">{status}</p>
    </form>
  );
}
