"use client";
import React, { useEffect, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";

// تعديل أدلة الشراء: النصوص تُحفظ عبر /api/admin/guides (سيرفر) لأن
// كتابات المتصفح لغير المالك تفشل بصمت بسبب قواعد Firestore.
const FIELDS = [
  { key: "title", label: "عنوان الدليل", rows: 1 },
  { key: "seoTitle", label: "عنوان SEO", rows: 1 },
  { key: "seoDescription", label: "الوصف التعريفي (SEO)", rows: 2 },
  { key: "excerpt", label: "المقتطف الظاهر في القوائم", rows: 3 },
  { key: "body", label: "نص الدليل", rows: 24, hint: "عناوين بـ ## و###، وقوائم تبدأ بـ - ، وروابط داخلية بصيغة [النص](/collections/bolero)" },
];

export default function AdminGuidesPage() {
  const [guides, setGuides] = useState(null);
  const [activeSlug, setActiveSlug] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    adminFetch("/api/admin/guides")
      .then((res) => res.json())
      .then((result) => {
        if (result?.success) {
          setGuides(result.data);
          setActiveSlug(result.data[0]?.slug || null);
        } else {
          setError("تعذر تحميل الأدلة. تأكد من تسجيل الدخول والصلاحية.");
        }
      })
      .catch(() => setError("تعذر تحميل الأدلة."));
  }, []);

  const active = guides?.find((g) => g.slug === activeSlug) || null;

  const updateField = (key, value) => {
    setGuides((prev) =>
      prev.map((g) => (g.slug === activeSlug ? { ...g, [key]: value } : g)),
    );
    setMessage("");
  };

  const save = async () => {
    if (!active) return;
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const res = await adminFetch("/api/admin/guides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(active),
      });
      const result = await res.json().catch(() => null);
      if (result?.success) {
        setMessage("تم الحفظ، والنص الجديد ظاهر الآن في الموقع.");
      } else {
        setError(`لم يتم الحفظ (${result?.error || res.status}). راجع الحقول وحاول مرة أخرى.`);
      }
    } catch {
      setError("لم يتم الحفظ بسبب خطأ في الاتصال.");
    } finally {
      setSaving(false);
    }
  };

  if (error && !guides) return <div className="p-6 text-red-600 font-bold">{error}</div>;
  if (!guides) return <div className="p-6">جارٍ تحميل الأدلة…</div>;

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto" dir="rtl">
      <h1 className="text-2xl font-bold mb-2">أدلة الشراء</h1>
      <p className="text-gray-600 mb-6">
        عدّل نص أي دليل ثم اضغط حفظ؛ يظهر التعديل في الموقع مباشرة. اللغة رسمية مهنية،
        دون أسعار أو عروض.
      </p>

      <div className="flex flex-wrap gap-2 mb-6">
        {guides.map((guide) => (
          <button
            key={guide.slug}
            onClick={() => setActiveSlug(guide.slug)}
            className={`px-4 py-2 rounded-full font-bold text-sm border ${
              guide.slug === activeSlug
                ? "bg-[#1A1A1A] text-white border-[#1A1A1A]"
                : "bg-white text-gray-700 border-gray-300"
            }`}
          >
            {guide.title}
          </button>
        ))}
      </div>

      {active && (
        <div className="space-y-5">
          <p className="text-sm text-gray-500">
            الرابط: <span dir="ltr">/guides/{active.slug}</span>
          </p>
          {FIELDS.map((field) => (
            <label key={field.key} className="block">
              <span className="font-bold text-sm">{field.label}</span>
              {field.hint && <span className="block text-xs text-gray-500 mt-1">{field.hint}</span>}
              {field.rows === 1 ? (
                <input
                  value={active[field.key] || ""}
                  onChange={(e) => updateField(field.key, e.target.value)}
                  className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white"
                />
              ) : (
                <textarea
                  value={active[field.key] || ""}
                  onChange={(e) => updateField(field.key, e.target.value)}
                  rows={field.rows}
                  className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white leading-relaxed"
                />
              )}
            </label>
          ))}

          <label className="flex items-center gap-2 font-bold text-sm">
            <input
              type="checkbox"
              checked={active.published !== false}
              onChange={(e) => updateField("published", e.target.checked)}
            />
            منشور في الموقع
          </label>

          {message && <p className="text-green-700 font-bold">{message}</p>}
          {error && <p className="text-red-600 font-bold">{error}</p>}

          <button
            onClick={save}
            disabled={saving}
            className="bg-[#1A1A1A] text-white px-8 py-3 rounded-full font-bold disabled:opacity-50"
          >
            {saving ? "جارٍ الحفظ…" : "حفظ الدليل"}
          </button>
        </div>
      )}
    </div>
  );
}
