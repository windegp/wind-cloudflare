"use client";
import React, { useEffect, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import { guideErrorMessage } from "@/lib/guidesErrors";
import { entryKey, findEntry, nextDraftSlug, slugTakenLocally } from "@/lib/guidesDrafts";
import {
  DEFAULT_GUIDE_IMAGE_POSITION_Y,
  normalizeGuideImagePositionY,
} from "@/lib/guideImagePosition";

// إدارة «دليل الشراء»: عنوان القسم والعنوان الفرعي، ومواضيع الدليل
// (إضافة/تعديل/حذف/إخفاء، وصورة للهاتف وصورة للديسكتوب لكل موضوع).
// الحفظ عبر /api/admin/guides (سيرفر) لأن كتابات المتصفح لغير المالك
// تفشل بصمت بسبب قواعد Firestore.
const FIELDS = [
  { key: "title", label: "عنوان الموضوع", rows: 1 },
  { key: "seoTitle", label: "عنوان SEO", rows: 1 },
  { key: "seoDescription", label: "الوصف التعريفي (SEO)", rows: 2 },
  { key: "excerpt", label: "الوصف المختصر الظاهر على الكارت", rows: 3 },
  { key: "imageMobile", label: "صورة الكارت للهاتف (رابط)", rows: 1, hint: "اتركها فارغة لاستخدام صورة الديسكتوب في الاثنين." },
  { key: "imageDesktop", label: "صورة الكارت للديسكتوب (رابط)", rows: 1, hint: "اتركها فارغة لاستخدام صورة الهاتف في الاثنين." },
  { key: "body", label: "نص الموضوع", rows: 24, hint: "عناوين بـ ## و###، وقوائم تبدأ بـ - ، وروابط داخلية بصيغة [النص](/collections/bolero)" },
];

const EMPTY_GUIDE = {
  slug: "",
  title: "",
  seoTitle: "",
  seoDescription: "",
  excerpt: "",
  imageMobile: "",
  imageDesktop: "",
  imagePositionY: DEFAULT_GUIDE_IMAGE_POSITION_Y,
  body: "",
  published: true,
  isNew: true,
};

export default function AdminGuidesPage() {
  const [guides, setGuides] = useState(null);
  const [deleted, setDeleted] = useState([]);
  const [section, setSection] = useState({ title: "", subtitle: "" });
  const [activeKey, setActiveKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    const res = await adminFetch("/api/admin/guides");
    const result = await res.json();
    if (!result?.success) throw new Error(result?.error || res.status);
    setGuides(result.data.guides);
    setDeleted(result.data.deletedGuides || []);
    setSection(result.data.section);
    setActiveKey((prev) =>
      result.data.guides.some((g) => entryKey(g) === prev)
        ? prev
        : entryKey(result.data.guides[0]) || null,
    );
  };

  useEffect(() => {
    load().catch(() => setError("تعذر تحميل الدليل. تأكد من تسجيل الدخول والصلاحية."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = findEntry(guides, activeKey);

  const updateField = (key, value) => {
    setGuides((prev) =>
      prev.map((g) => (entryKey(g) === activeKey ? { ...g, [key]: value } : g)),
    );
    setMessage("");
  };

  const post = async (payload) => {
    const res = await adminFetch("/api/admin/guides", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await res.json().catch(() => null);
    if (!result?.success) throw new Error(result?.error || res.status);
    return result;
  };

  const run = async (fn, successMessage) => {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await fn();
      setMessage(successMessage);
    } catch (err) {
      setError(guideErrorMessage(err.message));
    } finally {
      setBusy(false);
    }
  };

  const saveSection = () =>
    run(async () => {
      await post({ action: "save-section", section });
    }, "تم حفظ عنوان القسم. صفحة الدليل وكروت الصفحة الرئيسية محدثة الآن.");

  const saveGuide = () => {
    if (!active) return;
    const slug = active.slug.trim().toLowerCase();
    // موضوع جديد بس هو اللي بيتأكد من إن الرابط مش مستخدم؛ تعديل موضوع موجود
    // مابيغيّرش رابطه أصلاً.
    if (active.isNew && slugTakenLocally(guides, slug, entryKey(active))) {
      setError("الرابط ده مستخدم لموضوع تاني في القائمة. غيّر الرابط أو افتح الموضوع الموجود.");
      return;
    }
    run(async () => {
      const { isNew, draftId, ...guide } = active;
      // الهوية (isNew/draftId) هي اللي بتحدد إن ده موضوع جديد ولا تعديل،
      // والسيرفر بيرفض موضوع جديد برابط موجود.
      await post({
        action: "save-guide",
        originalSlug: isNew ? "" : slug,
        guide: { ...guide, slug },
      });
      await load();
      setActiveKey(slug);
    }, "تم الحفظ. صفحة الموضوع وكروت الصفحة الرئيسية محدثة الآن.");
  };

  const addGuide = () => {
    const slug = nextDraftSlug((guides || []).map((g) => g.slug));
    const draftId = `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setGuides((prev) => [...prev, { ...EMPTY_GUIDE, slug, draftId }]);
    setActiveKey(draftId);
    setMessage("");
    setError("");
  };

  const deleteGuide = () => {
    if (!active) return;
    if (!window.confirm(`حذف موضوع «${active.title || active.slug}» من الموقع؟ تقدر ترجّعه من قائمة المحذوفة.`)) return;
    run(async () => {
      if (!active.isNew) await post({ action: "delete-guide", slug: active.slug });
      setGuides((prev) => prev.filter((g) => entryKey(g) !== entryKey(active)));
      setActiveKey(null);
      await load().catch(() => {});
    }, "تم حذف الموضوع من الموقع. موجود في قائمة المحذوفة لو حبيت ترجّعه.");
  };

  const restoreGuide = (slug) =>
    run(async () => {
      await post({ action: "restore-guide", slug });
      await load();
      setActiveKey(slug);
    }, "تم استرجاع الموضوع وظهوره في الموقع من جديد.");

  if (error && !guides) return <div className="p-6 text-red-600 font-bold">{error}</div>;
  if (!guides) return <div className="p-6">جارٍ تحميل الدليل…</div>;

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto" dir="rtl">
      <h1 className="text-2xl font-bold mb-2">دليل الشراء</h1>
      <p className="text-gray-600 mb-6">
        القسم يظهر دائمًا في آخر الصفحة الرئيسية قبل الفوتر، ويعرض 3 مواضيع في
        الصفحة مع أسهم تنقل لو زادوا عن 3. صفحة /guides بتعرض كل المواضيع المنشورة.
        اللغة رسمية مهنية، دون أسعار أو عروض.
      </p>

      <div className="border border-gray-200 rounded-lg p-4 mb-8 space-y-4 bg-white">
        <h2 className="font-bold">عنوان القسم في الصفحة الرئيسية</h2>
        <label className="block">
          <span className="font-bold text-sm">العنوان</span>
          <input
            value={section.title}
            onChange={(e) => setSection({ ...section, title: e.target.value })}
            className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white"
          />
        </label>
        <label className="block">
          <span className="font-bold text-sm">العنوان الفرعي (آخر السطر)</span>
          <input
            value={section.subtitle}
            onChange={(e) => setSection({ ...section, subtitle: e.target.value })}
            className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white"
          />
        </label>
        <button
          onClick={saveSection}
          disabled={busy}
          className="bg-[#1A1A1A] text-white px-6 py-2.5 font-bold disabled:opacity-50"
        >
          حفظ عنوان القسم
        </button>
      </div>

      <div className="flex flex-wrap gap-2 mb-6">
        {guides.map((guide) => (
          <button
            key={entryKey(guide)}
            onClick={() => setActiveKey(entryKey(guide))}
            className={`px-4 py-2 font-bold text-sm border ${
              entryKey(guide) === activeKey
                ? "bg-[#1A1A1A] text-white border-[#1A1A1A]"
                : "bg-white text-gray-700 border-gray-300"
            }`}
          >
            {guide.title || "موضوع جديد"}
            {guide.published === false ? " (مخفي)" : ""}
          </button>
        ))}
        <button
          onClick={addGuide}
          className="px-4 py-2 font-bold text-sm border border-dashed border-gray-400 bg-white text-gray-700"
        >
          + إضافة موضوع
        </button>
      </div>

      {deleted.length > 0 && (
        <div className="border border-dashed border-gray-400 rounded-lg p-4 mb-6 bg-gray-50">
          <h2 className="font-bold mb-1">مواضيع محذوفة</h2>
          <p className="text-xs text-gray-600 mb-3">
            محذوفة من الموقع وممكن استرجاعها في أي وقت. المواضيع الأساسية معلّمة بـ«أساسي».
          </p>
          <div className="flex flex-wrap gap-2">
            {deleted.map((item) => (
              <button
                key={item.slug}
                onClick={() => restoreGuide(item.slug)}
                disabled={busy}
                title={item.slug}
                className="px-3 py-2 text-sm font-bold border border-gray-400 bg-white text-gray-800 disabled:opacity-50"
              >
                استرجاع: {item.title}
                {item.builtin ? " (أساسي)" : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      {active && (
        <div className="space-y-5">
          <label className="block">
            <span className="font-bold text-sm">رابط الموضوع (slug بالإنجليزية)</span>
            <span className="block text-xs text-gray-500 mt-1">
              يظهر في الرابط: /guides/{active.slug} — لا تغيّره بعد النشر حتى لا ينكسر الرابط.
            </span>
            <input
              dir="ltr"
              value={active.slug}
              disabled={!active.isNew}
              onChange={(e) => {
                const slug = e.target.value;
                setGuides((prev) =>
                  prev.map((g) => (entryKey(g) === activeKey ? { ...g, slug } : g)),
                );
              }}
              className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white disabled:bg-gray-100"
            />
          </label>

          {FIELDS.map((field) => (
            <label key={field.key} className="block">
              <span className="font-bold text-sm">{field.label}</span>
              {field.hint && <span className="block text-xs text-gray-500 mt-1">{field.hint}</span>}
              {field.rows === 1 ? (
                <input
                  dir={field.key.startsWith("image") ? "ltr" : undefined}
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
              {field.key.startsWith("image") && active[field.key] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={active[field.key]}
                  alt=""
                  className="mt-2 h-28 w-44 object-cover border border-gray-200"
                />
              )}
            </label>
          ))}


          <div className="border border-gray-200 rounded-lg p-4 bg-white space-y-4">
            <div>
              <span className="font-bold text-sm">تمركز الصورة رأسيًا</span>
              <span className="block text-xs text-gray-500 mt-1">
                منزلق واحد للهاتف والديسكتوب معًا، بيحرّك الصورة فوق وتحت أثناء
                العرض من غير قص أو تعديل الصورة الأصلية. حرّكه وشوف المعاينة،
                وبعدين احفظ الموضوع.
              </span>
            </div>
            <div className="flex items-center gap-3" dir="rtl">
              <span className="text-xs text-gray-600 whitespace-nowrap">إظهار أعلى الصورة</span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={normalizeGuideImagePositionY(active.imagePositionY)}
                onChange={(e) =>
                  updateField("imagePositionY", Number(e.target.value))
                }
                className="w-full accent-[#1A1A1A]"
                aria-label="تمركز الصورة رأسيًا"
              />
              <span className="text-xs text-gray-600 whitespace-nowrap">إظهار أسفل الصورة</span>
              <span className="text-sm font-bold w-12 text-center" dir="ltr">
                {normalizeGuideImagePositionY(active.imagePositionY)}%
              </span>
            </div>
            {(active.imageMobile || active.imageDesktop) && (
              <div className="relative overflow-hidden bg-[#111111] max-w-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={active.imageMobile || active.imageDesktop}
                  alt=""
                  style={{
                    objectPosition: `center ${normalizeGuideImagePositionY(active.imagePositionY)}%`,
                  }}
                  className="w-full h-[250px] object-cover opacity-90"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white px-4 pb-4 pt-14">
                  <div className="text-[17px] font-bold leading-snug">
                    {active.title || "عنوان الموضوع"}
                  </div>
                  {active.excerpt && (
                    <p className="text-[#E5E5E5] text-[12.5px] leading-[1.7] mt-1.5 line-clamp-2">
                      {active.excerpt}
                    </p>
                  )}
                  <span className="inline-block mt-3 bg-white text-[#1A1A1A] text-xs font-bold px-[18px] py-2">
                    قراءة الدليل
                  </span>
                </div>
              </div>
            )}
            <p className="text-xs text-gray-500">
              المعاينة بشكل كارت الصفحة الرئيسية. نفس التمركز بيُطبق على كروت
              الرئيسية وصفحة الدليل وهيدر صفحة المقال.
            </p>
          </div>

          <label className="flex items-center gap-2 font-bold text-sm">
            <input
              type="checkbox"
              checked={active.published !== false}
              onChange={(e) => updateField("published", e.target.checked)}
            />
            منشور في الموقع (إلغاء التحديد يخفيه دون حذف)
          </label>

          {message && <p className="text-green-700 font-bold">{message}</p>}
          {error && <p className="text-red-600 font-bold">{error}</p>}

          <div className="flex flex-wrap gap-3">
            <button
              onClick={saveGuide}
              disabled={busy}
              className="bg-[#1A1A1A] text-white px-8 py-3 font-bold disabled:opacity-50"
            >
              {busy ? "جارٍ التنفيذ…" : "حفظ الموضوع"}
            </button>
            <button
              onClick={deleteGuide}
              disabled={busy}
              className="bg-white text-red-700 border border-red-300 px-8 py-3 font-bold disabled:opacity-50"
            >
              حذف الموضوع
            </button>
          </div>
        </div>
      )}
      {!active && message && <p className="text-green-700 font-bold">{message}</p>}
    </div>
  );
}
