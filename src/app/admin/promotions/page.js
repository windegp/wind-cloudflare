"use client";

import { DEFAULT_NEWSLETTER_SUBTITLE, DEFAULT_NEWSLETTER_TITLE } from "@/lib/subscriberDiscount";
import { adminFetch } from "@/lib/adminFetch";
import {
  validatePromotionsSettings, buildPromotionsSettings, buildPromotionsSettingsPatch,
  compareSavedSettings, describeSettingsSaveFailure, describeBlockedSave,
} from "@/lib/promotionsSettingsSave";
import { useState, useEffect, useCallback } from "react";
import { getDb } from "@/lib/firebase";
import { collection, doc, getDoc, getDocs, limit, query, updateDoc } from "firebase/firestore/lite";
import EmailRecommendationPicker from "@/components/admin/EmailRecommendationPicker";
import {
  Tag, Plus, Trash2, Edit2, Save, AlertTriangle, CheckCircle2,
  Truck, RefreshCw, AlertCircle, Calendar, X, Search
} from "@/components/icons-extra";

export const dynamic = "force-dynamic";

const CODE_TYPES = [
  { value: "free_shipping", label: "شحن مجاني",       icon: "🚚" },
  { value: "percent",       label: "خصم نسبة %",      icon: "%" },
  { value: "fixed",         label: "خصم مبلغ ثابت",   icon: "ج.م" },
];

const USAGE_TYPES = [
  { value: "unlimited",          label: "غير محدود" },
  { value: "once_per_customer",  label: "مرة واحدة لكل عميل" },
  { value: "single_use",         label: "مرة واحدة فقط (كلي)" },
  { value: "limited",            label: "عدد محدد من الاستخدامات" },
];

const EMPTY_CODE = {
  code: "", type: "free_shipping", value: "", scope: "all",
  usageType: "unlimited", maxUses: 1, firstOrderOnly: false,
  active: true, expiresAt: "",
};

function StatusBadge({ active, expiresAt }) {
  const isExpired = expiresAt && new Date(expiresAt) < new Date();
  if (isExpired) return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-500">منتهي</span>;
  if (!active)   return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-500">معطّل</span>;
  return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-600">نشط</span>;
}

function formatCodeValue(c) {
  if (c.type === "free_shipping") return "شحن مجاني";
  if (c.type === "percent")       return `${c.value}% خصم`;
  if (c.type === "fixed")         return `${c.value} ج.م خصم`;
  return "-";
}

function formatUsage(c) {
  if (c.usageType === "unlimited")         return "غير محدود";
  if (c.usageType === "once_per_customer") return "مرة/عميل";
  if (c.usageType === "single_use")        return `${c.usedCount || 0} / 1`;
  if (c.usageType === "limited")           return `${c.usedCount || 0} / ${c.maxUses}`;
  return "-";
}

export default function PromotionsPage() {
  const [loading,        setLoading]        = useState(true);
  const [saving,         setSaving]         = useState(false);
  const [toast,          setToast]          = useState(null);
  const [search,         setSearch]         = useState("");

  const [shippingCost,            setShippingCost]            = useState(70);
  const [freeShippingThreshold,   setFreeShippingThreshold]   = useState(0);
  const [firstOrderEnabled,       setFirstOrderEnabled]       = useState(false);
  const [firstOrderDiscount,      setFirstOrderDiscount]      = useState(10);
  const [nextOrderEnabled,        setNextOrderEnabled]        = useState(false);
  const [nextOrderPercent,        setNextOrderPercent]        = useState(10);
  const [emailRecommendationHandles, setEmailRecommendationHandles] = useState("");
  const [emailRecommendationTopUp,   setEmailRecommendationTopUp]   = useState(true);
  const [pickerProducts,          setPickerProducts]          = useState([]);
  const [subEnabled,              setSubEnabled]              = useState(false);
  const [subName,                 setSubName]                 = useState("خصم المشتركين");
  const [subType,                 setSubType]                 = useState("percent");
  const [subValue,                setSubValue]                = useState(10);
  const [subFirstOnly,            setSubFirstOnly]            = useState(true);
  const [gameEnabled,             setGameEnabled]             = useState(false);
  const [gamePercent,             setGamePercent]             = useState(15);
  const [gameMissPercent,         setGameMissPercent]         = useState(5);
  const [gameFirstOnly,           setGameFirstOnly]           = useState(true);
  const [nlTitle,                 setNlTitle]                 = useState(DEFAULT_NEWSLETTER_TITLE);
  const [nlSubtitle,              setNlSubtitle]              = useState(DEFAULT_NEWSLETTER_SUBTITLE);
  const [origSettings,            setOrigSettings]            = useState(null);

  const [codes,          setCodes]          = useState([]);
  const [showForm,       setShowForm]       = useState(false);
  const [editingCode,    setEditingCode]    = useState(null);
  const [form,           setForm]           = useState(EMPTY_CODE);
  const [formError,      setFormError]      = useState("");
  const [deleteConfirm,  setDeleteConfirm]  = useState(null);
  const [conflicts,      setConflicts]      = useState([]);

  // ── جلب البيانات: إعدادات الشحن من Firestore مباشرة (قراءتها عامة)،
  //    والأكواد من API السيرفر — قراءة promoCodes من المتصفح مرفوضة
  //    للموظفين في قواعد Firestore (للمالك فقط).
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const db = getDb();

      // إعدادات الشحن
      const settingsSnap = await getDoc(doc(db, "settings", "siteSettings"));
      const settingsData = settingsSnap.exists() ? settingsSnap.data() : {};
      const promo = settingsData.promotions || { shippingCost: 70, freeShippingThreshold: 0 };
      setShippingCost(promo.shippingCost ?? 70);
      setFreeShippingThreshold(promo.freeShippingThreshold ?? 0);
      setFirstOrderEnabled(promo.firstOrderEnabled ?? false);
      setFirstOrderDiscount(promo.firstOrderDiscount ?? 10);
      setNextOrderEnabled(promo.nextOrderEmail?.enabled === true);
      setNextOrderPercent(promo.nextOrderEmail?.percent ?? 10);
      const emailPicks = promo.orderEmailRecommendations || {};
      setEmailRecommendationHandles((Array.isArray(emailPicks.productIds) ? emailPicks.productIds : []).join(", "));
      setEmailRecommendationTopUp(emailPicks.topUp !== false);
      const sd = promo.subscriberDiscount || {};
      setSubEnabled(sd.enabled === true);
      setSubName(sd.name || "خصم المشتركين");
      setSubType(sd.type === "fixed" ? "fixed" : "percent");
      setSubValue(sd.value ?? 10);
      setSubFirstOnly(sd.firstOrderOnly !== false);
      setGameEnabled(promo.subscriberGame?.enabled === true);
      setGamePercent(promo.subscriberGame?.percent ?? 15);
      setGameMissPercent(promo.subscriberGame?.missPercent ?? 5);
      setGameFirstOnly(promo.subscriberGame?.firstOrderOnly !== false);
      setNlTitle(promo.newsletterTitle || DEFAULT_NEWSLETTER_TITLE);
      setNlSubtitle(promo.newsletterSubtitle ?? DEFAULT_NEWSLETTER_SUBTITLE);
      setOrigSettings(promo);

      // الأكواد — من API السيرفر (/api/admin/promotions)
      const codesRes = await adminFetch("/api/admin/promotions");
      const codesBody = await codesRes.json();
      if (!codesRes.ok || !codesBody?.success) {
        throw new Error(codesBody?.error || "promotions_list_failed");
      }
      const list = (codesBody.codes || []).map(d => ({
        id: d.id,
        ...d,
        expiresAt: d.expiresAt ? String(d.expiresAt).slice(0, 10) : null,
      }));
      setCodes(list);

      // كتالوج المنتجات لاختيار «قد يعجبك أيضاً» في إيميل التأكيد.
      try {
        const productsSnap = await getDocs(query(collection(db, "products"), limit(300)));
        setPickerProducts(productsSnap.docs.map((row) => ({ id: row.id, ...row.data() })));
      } catch { setPickerProducts([]); }
    } catch (err) {
      showToast("فشل تحميل البيانات: " + err.message, false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── تحذيرات التعارض ──────────────────────────────────────────
  useEffect(() => {
    const warns = [];
    const activePct = codes.filter(c => c.active && c.type === "percent");
    if (activePct.length > 1)
      warns.push(`يوجد ${activePct.length} أكواد خصم نسبة% نشطة — سيُطبَّق الأعلى فقط عند الدفع`);
    if (Number(freeShippingThreshold) > 0) {
      const unlimitedFree = codes.filter(c => c.active && c.type === "free_shipping" && c.usageType === "unlimited");
      if (unlimitedFree.length > 0)
        warns.push("حد الشحن المجاني مفعّل مع كود شحن مجاني غير محدود — العميل سيحصل على الشحن مجاناً دائماً تقريباً");
    }
    setConflicts(warns);
  }, [codes, freeShippingThreshold]);

  // النجاح بيختفي لوحده؛ الفشل بيفضل لحد ما الموظف يقفله — عشان فشل الحفظ
  // مايعدّيش كنجاح لمجرد إن التوست اختفى.
  const showToast = (msg, ok = true) => {
    setToast({ msg, ok, sticky: !ok });
    if (ok) setTimeout(() => setToast((current) => (current && current.ok ? null : current)), 3500);
  };
  const dismissToast = () => setToast(null);

  // ── حفظ إعدادات الشحن مباشرة في Firestore ───────────────────
  const saveSettings = async () => {
    setSaving(true);
    try {
      const db = getDb();
      // التحقق في مكان واحد؛ الحقل اللي منع الحفظ بيتسمّى في الرسالة.
      const validation = validatePromotionsSettings({
        shippingCost, freeShippingThreshold, firstOrderEnabled, firstOrderDiscount,
        gameEnabled, gamePercent, gameMissPercent,
        subEnabled, subValue, subType, subName,
      });
      if (!validation.ok) {
        showToast(describeBlockedSave(validation), false);
        return;
      }
      // نفس القيم بتُستخدم للكتابة وللتحقق بعد الحفظ (مصدر واحد).
      const formState = {
        shippingCost, freeShippingThreshold, firstOrderEnabled, firstOrderDiscount,
        nextOrderEnabled, nextOrderPercent,
        subEnabled, subName, subType, subValue, subFirstOnly,
        gameEnabled, gamePercent, gameMissPercent, gameFirstOnly,
        nlTitle, nlSubtitle,
        emailRecommendationHandles, emailRecommendationTopUp,
      };
      const expected = buildPromotionsSettings(formState);
      await updateDoc(doc(db, "settings", "siteSettings"), buildPromotionsSettingsPatch(formState));

      // قراءة تحقق: نقرأ المستند تاني ونقارن اللي رجع باللي اتبعت.
      const readBack = await getDoc(doc(db, "settings", "siteSettings"));
      const storedPromotions = readBack.exists() ? (readBack.data()?.promotions ?? null) : null;
      const comparison = compareSavedSettings({ promotions: expected }, { promotions: storedPromotions });
      if (!comparison.ok) {
        showToast(describeSettingsSaveFailure(comparison.mismatches), false);
        return;
      }

      setOrigSettings(expected);
      // مسح KV cache عشان التغييرات تنعكس فوراً على الموقع
      await adminFetch("/api/revalidate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "site_settings" }),
      });
      showToast("تم حفظ إعدادات الشحن ✓");
    } catch (err) {
      showToast("فشل الحفظ: " + (err?.message || "خطأ غير معروف"), false);
    } finally {
      setSaving(false);
    }
  };

  // ── نموذج الكود ──────────────────────────────────────────────
  const openNewForm = () => {
    setEditingCode(null);
    setForm(EMPTY_CODE);
    setFormError("");
    setShowForm(true);
  };

  const openEditForm = (c) => {
    setEditingCode(c.id);
    setForm({
      code:           c.id,
      type:           c.type,
      value:          c.value,
      scope:          Array.isArray(c.scope) ? c.scope.join(", ") : c.scope,
      usageType:      c.usageType,
      maxUses:        c.maxUses || 1,
      firstOrderOnly: c.firstOrderOnly || false,
      active:         c.active !== false,
      expiresAt:      c.expiresAt || "",
    });
    setFormError("");
    setShowForm(true);
  };

  const validateForm = () => {
    if (!form.code.trim())                                      return "الكود مطلوب";
    if (!/^[A-Z0-9_-]+$/i.test(form.code.trim()))             return "الكود يحتوي على حروف غير مسموح بها (أحرف إنجليزية وأرقام فقط)";
    if (form.type !== "free_shipping" && (!form.value || Number(form.value) <= 0))
                                                                return "قيمة الخصم يجب أن تكون أكبر من صفر";
    if (form.type === "percent" && Number(form.value) > 100)    return "نسبة الخصم لا يمكن أن تتجاوز 100%";
    if ((form.usageType === "single_use" || form.usageType === "limited") && Number(form.maxUses) < 1)
                                                                return "عدد الاستخدامات يجب أن يكون 1 على الأقل";
    return null;
  };

  // ── حفظ الكود عبر API السيرفر ───────────────────────────────
  const saveCode = async () => {
    const err = validateForm();
    if (err) return setFormError(err);
    setFormError("");
    setSaving(true);

    const normalizedCode = form.code.trim().toUpperCase();
    const rawScope = form.scope.trim();
    const scope = rawScope === "all" || !rawScope
      ? "all"
      : rawScope.split(",").map(s => s.trim()).filter(Boolean);

    try {
      const promoData = {
        type:           form.type,
        value:          Number(form.value) || 0,
        scope,
        usageType:      form.usageType || "unlimited",
        maxUses:        Number(form.maxUses) || 1,
        firstOrderOnly: Boolean(form.firstOrderOnly),
        active:         Boolean(form.active),
        expiresAt:      form.expiresAt || null,
        updatedAt:      new Date().toISOString(),
      };

      // الكتابة في promoCodes تتم عبر API السيرفر — كتابة المتصفح
      // المباشرة مرفوضة للموظفين في قواعد Firestore.
      const res = await adminFetch("/api/admin/promotions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: normalizedCode, data: promoData, create: !editingCode }),
      });
      const body = await res.json();
      if (!res.ok || !body?.success) {
        if (body?.error === "code_exists") {
          setFormError("هذا الكود موجود بالفعل");
          setSaving(false);
          return;
        }
        throw new Error(body?.error || "promotions_save_failed");
      }

      showToast(editingCode ? "تم تعديل الكود ✓" : "تم إنشاء الكود ✓");
      setShowForm(false);
      fetchData();
    } catch (err) {
      showToast("فشل الحفظ: " + err.message, false);
    } finally {
      setSaving(false);
    }
  };

  // ── حذف كود عبر API السيرفر ─────────────────────────────────
  const deleteCode = async (id) => {
    setSaving(true);
    try {
      const res = await adminFetch(
        `/api/admin/promotions?code=${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      const body = await res.json();
      if (!res.ok || !body?.success) {
        throw new Error(body?.error || "promotions_delete_failed");
      }
      showToast("تم حذف الكود ✓");
      setDeleteConfirm(null);
      fetchData();
    } catch (err) {
      showToast("فشل الحذف: " + err.message, false);
    } finally {
      setSaving(false);
    }
  };

  const filteredCodes = codes.filter(c =>
    !search || c.id.toLowerCase().includes(search.toLowerCase())
  );

  const setField = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const settingsChanged = origSettings &&
    (Number(shippingCost)           !== Number(origSettings.shippingCost)           ||
     Number(freeShippingThreshold)  !== Number(origSettings.freeShippingThreshold)  ||
     Boolean(firstOrderEnabled)     !== Boolean(origSettings.firstOrderEnabled)     ||
     Number(firstOrderDiscount)     !== Number(origSettings.firstOrderDiscount) ||
     Boolean(nextOrderEnabled)      !== Boolean(origSettings.nextOrderEmail?.enabled) ||
     Number(nextOrderPercent)       !== Number(origSettings.nextOrderEmail?.percent ?? 10) ||
     String(emailRecommendationHandles || "").replace(/\s+/g, "") !== (Array.isArray(origSettings.orderEmailRecommendations?.productIds) ? origSettings.orderEmailRecommendations.productIds.join(",") : "") ||
     Boolean(emailRecommendationTopUp) !== (origSettings.orderEmailRecommendations?.topUp !== false) ||
     JSON.stringify({ e: subEnabled, n: subName, t: subType, v: Number(subValue), f: subFirstOnly, ge: gameEnabled, gp: Number(gamePercent), gm: Number(gameMissPercent), gf: gameFirstOnly }) !==
       JSON.stringify({
         e: origSettings.subscriberDiscount?.enabled === true,
         n: origSettings.subscriberDiscount?.name || "خصم المشتركين",
         t: origSettings.subscriberDiscount?.type === "fixed" ? "fixed" : "percent",
         v: Number(origSettings.subscriberDiscount?.value ?? 10),
         f: origSettings.subscriberDiscount?.firstOrderOnly !== false,
         ge: origSettings.subscriberGame?.enabled === true,
         gp: Number(origSettings.subscriberGame?.percent ?? 15),
         gm: Number(origSettings.subscriberGame?.missPercent ?? 5),
         gf: origSettings.subscriberGame?.firstOrderOnly !== false,
       }) ||
     String(nlTitle).trim()    !== String(origSettings.newsletterTitle || DEFAULT_NEWSLETTER_TITLE).trim() ||
     String(nlSubtitle).trim() !== String(origSettings.newsletterSubtitle ?? DEFAULT_NEWSLETTER_SUBTITLE).trim());

  return (
    <div className="min-h-screen bg-[#f4f6f8] font-sans" dir="rtl">

      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl shadow-lg text-sm font-bold flex items-start gap-2 max-w-[min(92vw,640px)] ${
          toast.ok ? "bg-emerald-600 text-white" : "bg-red-600 text-white"
        }`}>
          <span className="mt-0.5 shrink-0">{toast.ok ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}</span>
          <span className="whitespace-pre-line leading-6 flex-1">{toast.msg}</span>
          {toast.sticky && (
            <button onClick={dismissToast} aria-label="إغلاق" title="إغلاق"
              className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer">
              <X size={16}/>
            </button>
          )}
        </div>
      )}

      {/* نافذة تأكيد الحذف */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-xl" dir="rtl">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-red-50 rounded-full flex items-center justify-center">
                <Trash2 size={18} className="text-red-500"/>
              </div>
              <h3 className="font-black text-gray-900">حذف الكود</h3>
            </div>
            <p className="text-sm text-gray-500 mb-5">
              هل أنت متأكد من حذف الكود <strong className="text-gray-800">{deleteConfirm}</strong>؟ لا يمكن التراجع.
            </p>
            <div className="flex gap-3">
              <button onClick={() => deleteCode(deleteConfirm)} disabled={saving}
                className="flex-1 py-2.5 bg-red-600 text-white rounded-xl font-bold text-sm hover:bg-red-700 transition disabled:opacity-60">
                {saving ? "جاري الحذف..." : "حذف"}
              </button>
              <button onClick={() => setDeleteConfirm(null)}
                className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-xl font-bold text-sm hover:bg-gray-200 transition">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* نافذة إنشاء/تعديل كود */}
      {showForm && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg my-4" dir="rtl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h2 className="font-black text-gray-900">
                {editingCode ? `تعديل: ${editingCode}` : "إنشاء كود جديد"}
              </h2>
              <button onClick={() => setShowForm(false)} className="p-1.5 hover:bg-gray-100 rounded-lg transition">
                <X size={18} className="text-gray-500"/>
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* الكود */}
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">الكود *</label>
                <input
                  value={form.code}
                  onChange={e => setField("code", e.target.value.toUpperCase())}
                  disabled={!!editingCode}
                  placeholder="مثال: SUMMER20"
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-mono font-bold tracking-wider uppercase focus:outline-none focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-400"
                />
              </div>

              {/* نوع الكود */}
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">نوع الخصم *</label>
                <div className="grid grid-cols-3 gap-2">
                  {CODE_TYPES.map(t => (
                    <button key={t.value} onClick={() => setField("type", t.value)}
                      className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                        form.type === t.value
                          ? "bg-gray-900 text-white border-gray-900"
                          : "bg-white text-gray-600 border-gray-200 hover:border-gray-400"
                      }`}>
                      {t.icon} {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* القيمة */}
              {form.type !== "free_shipping" && (
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1.5">
                    {form.type === "percent" ? "نسبة الخصم (%)" : "مبلغ الخصم (ج.م)"} *
                  </label>
                  <input
                    type="number" min="1" max={form.type === "percent" ? 100 : undefined}
                    value={form.value}
                    onChange={e => setField("value", e.target.value)}
                    placeholder={form.type === "percent" ? "مثال: 15" : "مثال: 50"}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400"
                  />
                </div>
              )}

              {/* نطاق المنتجات */}
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">نطاق التطبيق</label>
                <input
                  value={form.scope}
                  onChange={e => setField("scope", e.target.value)}
                  placeholder='all = كل المنتجات   أو   handle1, handle2 لمنتجات محددة'
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400"
                />
                <p className="text-[10px] text-gray-400 mt-1">
                  اكتب <code className="bg-gray-100 px-1 rounded">all</code> لكل المنتجات، أو handles مفصولة بفاصلة للمنتجات المحددة
                </p>
              </div>

              {/* نوع الاستخدام */}
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">قيود الاستخدام</label>
                <select
                  value={form.usageType}
                  onChange={e => setField("usageType", e.target.value)}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400 bg-white"
                >
                  {USAGE_TYPES.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>

              {/* عدد الاستخدامات */}
              {(form.usageType === "single_use" || form.usageType === "limited") && (
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1.5">عدد الاستخدامات المسموحة</label>
                  <input
                    type="number" min="1"
                    value={form.maxUses}
                    onChange={e => setField("maxUses", e.target.value)}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400"
                  />
                </div>
              )}

              {/* أول طلب فقط */}
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div onClick={() => setField("firstOrderOnly", !form.firstOrderOnly)}
                  className={`w-10 h-6 rounded-full transition-colors flex items-center ${form.firstOrderOnly ? "bg-emerald-500" : "bg-gray-200"}`}>
                  <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${form.firstOrderOnly ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                </div>
                <span className="text-sm font-bold text-gray-700">للطلب الأول فقط (عميل جديد)</span>
              </label>

              {/* تاريخ الانتهاء */}
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">تاريخ انتهاء الصلاحية (اختياري)</label>
                <input
                  type="date"
                  value={form.expiresAt}
                  onChange={e => setField("expiresAt", e.target.value)}
                  min={new Date().toISOString().split("T")[0]}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400"
                />
                <p className="text-[10px] text-gray-400 mt-1">اتركه فارغاً للكود الدائم</p>
              </div>

              {/* نشط/معطل */}
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div onClick={() => setField("active", !form.active)}
                  className={`w-10 h-6 rounded-full transition-colors flex items-center ${form.active ? "bg-emerald-500" : "bg-gray-300"}`}>
                  <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${form.active ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                </div>
                <span className="text-sm font-bold text-gray-700">الكود نشط</span>
              </label>

              {formError && (
                <div className="flex items-center gap-2 text-red-600 text-xs font-bold bg-red-50 p-3 rounded-xl">
                  <AlertCircle size={14}/> {formError}
                </div>
              )}
            </div>

            <div className="px-6 pb-6 flex gap-3">
              <button onClick={saveCode} disabled={saving}
                className="flex-1 py-3 bg-gray-900 text-white rounded-xl font-bold text-sm hover:bg-black transition flex items-center justify-center gap-2 disabled:opacity-60">
                <Save size={15}/>
                {saving ? "جاري الحفظ..." : editingCode ? "حفظ التعديلات" : "إنشاء الكود"}
              </button>
              <button onClick={() => setShowForm(false)}
                className="flex-1 py-3 bg-gray-100 text-gray-700 rounded-xl font-bold text-sm hover:bg-gray-200 transition">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ المحتوى الرئيسي ══ */}
      <div className="max-w-4xl mx-auto py-8 px-4 space-y-8">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white rounded-xl shadow-sm border border-gray-200">
              <Tag className="text-[#008060]" size={22}/>
            </div>
            <div>
              <h1 className="text-2xl font-black text-gray-900">العروض والخصومات</h1>
              <p className="text-xs text-gray-500 font-medium mt-0.5">إدارة أكواد الخصم وإعدادات الشحن</p>
            </div>
          </div>
          <button onClick={fetchData} className="p-2 hover:bg-white rounded-xl transition text-gray-400 hover:text-gray-700">
            <RefreshCw size={16}/>
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-40 text-gray-400">
            <RefreshCw size={20} className="animate-spin mr-2"/> جاري التحميل...
          </div>
        ) : (
          <>
            {/* تحذيرات التعارض */}
            {conflicts.length > 0 && (
              <div className="space-y-2">
                {conflicts.map((w, i) => (
                  <div key={i} className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4">
                    <AlertTriangle size={16} className="text-amber-500 mt-0.5 shrink-0"/>
                    <p className="text-sm text-amber-800 font-medium">{w}</p>
                  </div>
                ))}
              </div>
            )}

            {/* ── إعدادات الشحن ── */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-2">
                <Truck size={18} className="text-gray-500"/>
                <h2 className="font-black text-gray-800">إعدادات الشحن العامة</h2>
              </div>
              <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-2">تكلفة الشحن الثابتة (ج.م)</label>
                  <input
                    type="number" min="0"
                    value={shippingCost}
                    onChange={e => setShippingCost(e.target.value)}
                    className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">المبلغ الثابت المضاف على كل طلب</p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-2">شحن مجاني عند الطلبات فوق (ج.م)</label>
                  <input
                    type="number" min="0"
                    value={freeShippingThreshold}
                    onChange={e => setFreeShippingThreshold(e.target.value)}
                    className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">
                    {Number(freeShippingThreshold) === 0
                      ? "🚫 معطّل — لا يوجد شحن مجاني تلقائي"
                      : `✅ الطلبات فوق ${freeShippingThreshold} ج.م تحصل على شحن مجاني`}
                  </p>
                </div>

                {/* ── خصم الطلب الأول ── */}
                <div className="sm:col-span-2 border-t border-gray-100 pt-5">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-bold text-gray-700">خصم الطلب الأول (عملاء جدد)</p>
                      <p className="text-[10px] text-gray-400 mt-0.5">يُطبَّق تلقائياً على أي عميل طلبه الأول بناءً على الإيميل أو التليفون</p>
                    </div>
                    <div onClick={() => setFirstOrderEnabled(p => !p)}
                      className={`w-11 h-6 rounded-full transition-colors cursor-pointer flex items-center ${firstOrderEnabled ? "bg-emerald-500" : "bg-gray-200"}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${firstOrderEnabled ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                    </div>
                  </div>
                  {firstOrderEnabled && (
                    <div className="flex items-center gap-3 mt-2">
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">نسبة الخصم %</label>
                        <input
                          type="number" min="1" max="100"
                          value={firstOrderDiscount}
                          onChange={e => setFirstOrderDiscount(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"
                          placeholder="مثال: 10"
                        />
                      </div>
                      <div className="flex-1 bg-emerald-50 border border-emerald-100 rounded-xl p-3">
                        <p className="text-[10px] text-emerald-700 font-bold">✅ نشط</p>
                        <p className="text-xs text-emerald-800 font-black mt-0.5">{firstOrderDiscount}% خصم للعملاء الجدد</p>
                        <p className="text-[10px] text-emerald-600 mt-1">يُتحقق عبر الإيميل والتليفون</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* ── خصم الطلب القادم في إيميل التأكيد ── */}
                <div className="sm:col-span-2 border-t border-gray-100 pt-5">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-bold text-gray-700">خصم الطلب القادم (في إيميل تأكيد أول طلب فقط)</p>
                      <p className="text-[10px] text-gray-400 mt-0.5">كود خاص بكل عميل، استعمال واحد، صلاحية 30 يوماً. لا يظهر في إيميلات الطلبات التالية.</p>
                    </div>
                    <div onClick={() => setNextOrderEnabled(p => !p)}
                      className={`w-11 h-6 rounded-full transition-colors cursor-pointer flex items-center ${nextOrderEnabled ? "bg-emerald-500" : "bg-gray-200"}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${nextOrderEnabled ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                    </div>
                  </div>
                  {nextOrderEnabled && (
                    <div className="flex items-center gap-3 mt-2">
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">نسبة الخصم %</label>
                        <input type="number" min="1" max="100" value={nextOrderPercent}
                          onChange={e => setNextOrderPercent(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400" />
                      </div>
                    </div>
                  )}
                </div>

                {/* ── منتجات «قد يعجبك أيضاً» في إيميل تأكيد الطلب ── */}
                <div className="sm:col-span-2 border-t border-gray-100 pt-5">
                  <div className="mb-3">
                    <p className="text-xs font-bold text-gray-700">منتجات «قد يعجبك أيضاً» في إيميل تأكيد الطلب</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      تظهر لأي منتج ليس له قائمة خاصة به. لو المنتج المختار غير متاح أو مؤرشف يتم تخطيه واستكمال العدد من الاختيار التلقائي.
                    </p>
                  </div>
                  <EmailRecommendationPicker
                    products={pickerProducts}
                    value={emailRecommendationHandles}
                    onChange={setEmailRecommendationHandles}
                  />
                  <label className="flex items-center gap-2 mt-3 cursor-pointer">
                    <input type="checkbox" checked={emailRecommendationTopUp}
                      onChange={(e) => setEmailRecommendationTopUp(e.target.checked)}
                      className="w-4 h-4 rounded cursor-pointer" />
                    <span className="text-[11px] font-bold text-gray-600">
                      إكمال العدد إلى 6 من الاختيار التلقائي عند اختيار أقل من ستة
                    </span>
                  </label>
                </div>

                {/* ── خصم المشتركين ── */}
                <div className="sm:col-span-2 border-t border-gray-100 pt-5">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-bold text-gray-700">خصم المشتركين في النشرة
                        <span className={`mr-2 px-2 py-0.5 rounded-full text-[10px] font-black ${subEnabled ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-500"}`}>
                          {subEnabled ? "مفعّل" : "متوقف"}
                        </span>
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">يُطبَّق تلقائياً لو إيميل العميل مشترك في الفوتر (لأول طلب مكتمل فقط لو "لأول طلب فقط" شغال). الأكبر بين خصم المشتركين وخصم الطلب الأول يتطبق ويتجمع مع العروض والأكواد والشحن المجاني المفعّل. مغلق افتراضياً. اضغط "حفظ" بعد التغيير.</p>
                    </div>
                    <div onClick={() => setSubEnabled(p => !p)}
                      className={`w-11 h-6 rounded-full transition-colors cursor-pointer flex items-center ${subEnabled ? "bg-emerald-500" : "bg-gray-200"}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${subEnabled ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                    </div>
                  </div>
                  {subEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">اسم الخصم (يظهر للعميل وفي الطلب)</label>
                        <input type="text" maxLength={60} value={subName} onChange={e => setSubName(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"/>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">النوع</label>
                        <select value={subType} onChange={e => setSubType(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400 bg-white">
                          <option value="percent">نسبة %</option>
                          <option value="fixed">مبلغ ثابت (ج.م)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">القيمة</label>
                        <input type="number" min="1" value={subValue} onChange={e => setSubValue(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"/>
                      </div>
                      <div className="sm:col-span-3 flex items-center justify-between">
                        <p className="text-xs font-bold text-gray-700">لأول طلب فقط</p>
                        <div onClick={() => setSubFirstOnly(p => !p)}
                          className={`w-11 h-6 rounded-full transition-colors cursor-pointer flex items-center ${subFirstOnly ? "bg-emerald-500" : "bg-gray-200"}`}>
                          <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${subFirstOnly ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* ── لعبة نافذة الاشتراك: تفعيل مستقل عن اشتراك الفوتر ── */}
                <div className="sm:col-span-2 border-t border-gray-100 pt-5">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-bold text-gray-700">لعبة نافذة الاشتراك (كرة سلة)
                        <span className={`mr-2 px-2 py-0.5 rounded-full text-[10px] font-black ${gameEnabled ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-500"}`}>
                          {gameEnabled ? "مفعّلة" : "متوقفة"}
                        </span>
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">تفعيلها مستقل تماماً عن خصم اشتراك الفوتر أعلاه: يمكن تشغيل اللعبة وإيقاف اشتراك الفوتر أو العكس، ولا يجتمع الخصمان لعميل واحد. 3 محاولات: إحراز أي سلة يعطي نسبة اللعبة الثابتة، وعدم إحراز أي سلة يعطي نسبة الإخفاق. الاشتراك بالإيميل ورقم الموبايل، والخصم يُطبَّق تلقائياً عند الدفع.</p>
                    </div>
                    <div onClick={() => setGameEnabled(p => !p)}
                      className={`w-11 h-6 rounded-full transition-colors cursor-pointer flex items-center shrink-0 ${gameEnabled ? "bg-emerald-500" : "bg-gray-200"}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${gameEnabled ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                    </div>
                  </div>
                  {gameEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">نسبة الخصم عند إحراز أي سلة %</label>
                        <input type="number" min="1" max="100" value={gamePercent} onChange={e => setGamePercent(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"/>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500 mb-1">نسبة حالة عدم إحراز أي سلة %</label>
                        <input type="number" min="0" max="100" value={gameMissPercent} onChange={e => setGameMissPercent(e.target.value)}
                          className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"/>
                      </div>
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-bold text-gray-700">لأول طلب فقط</p>
                        <div onClick={() => setGameFirstOnly(p => !p)}
                          className={`w-11 h-6 rounded-full transition-colors cursor-pointer flex items-center ${gameFirstOnly ? "bg-emerald-500" : "bg-gray-200"}`}>
                          <div className={`w-4 h-4 bg-white rounded-full shadow mx-1 transition-transform ${gameFirstOnly ? "translate-x-[-4px] mr-auto ml-1" : ""}`}/>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* ── نص اشتراك النشرة في الفوتر ── */}
                <div className="sm:col-span-2 border-t border-gray-100 pt-5">
                  <p className="text-xs font-bold text-gray-700 mb-1">نص الاشتراك فوق خانة الإيميل في الفوتر</p>
                  <p className="text-[10px] text-gray-400 mb-3">النص ده بيظهر لما خصم المشتركين مفعّل (لو فضيت الخانة بيرجع النص الافتراضي). لما تتوقف الخصم، الفوتر بيعرض تلقائياً "اشترك ليصلك أحدث العروض". اتأكد إن النص يطابق الخصم الفعلي.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input type="text" maxLength={80} value={nlTitle} onChange={e => setNlTitle(e.target.value)} placeholder={DEFAULT_NEWSLETTER_TITLE}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"/>
                    <input type="text" maxLength={80} value={nlSubtitle} onChange={e => setNlSubtitle(e.target.value)} placeholder={DEFAULT_NEWSLETTER_SUBTITLE}
                      className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-gray-400"/>
                  </div>
                </div>

              </div>

              {Number(freeShippingThreshold) > 0 && Number(freeShippingThreshold) <= Number(shippingCost) && (
                <div className="mx-6 mb-4 flex items-center gap-2 text-amber-700 text-xs font-bold bg-amber-50 border border-amber-200 p-3 rounded-xl">
                  <AlertTriangle size={13}/> حد الشحن المجاني أقل من أو يساوي تكلفة الشحن — الشحن سيكون مجانياً دائماً تقريباً
                </div>
              )}

              <div className="px-6 pb-6">
                <button onClick={saveSettings} disabled={saving || !settingsChanged}
                  className="flex items-center gap-2 px-6 py-2.5 bg-gray-900 text-white rounded-xl font-bold text-sm hover:bg-black transition disabled:opacity-40 disabled:cursor-not-allowed">
                  <Save size={14}/>
                  {saving ? "جاري الحفظ..." : "حفظ إعدادات الشحن"}
                </button>
                {!settingsChanged && origSettings && (
                  <p className="text-[10px] text-gray-400 mt-2">لا توجد تغييرات للحفظ</p>
                )}
              </div>
            </div>

            {/* ── أكواد الخصم ── */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Tag size={18} className="text-gray-500"/>
                  <h2 className="font-black text-gray-800">أكواد الخصم</h2>
                  <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full font-bold">{codes.length} كود</span>
                </div>
                <button onClick={openNewForm}
                  className="flex items-center gap-1.5 px-4 py-2 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-black transition">
                  <Plus size={14}/> كود جديد
                </button>
              </div>

              {codes.length > 4 && (
                <div className="px-6 py-3 border-b border-gray-100">
                  <div className="relative">
                    <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"/>
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالكود..."
                      className="w-full pr-9 pl-3 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400"/>
                  </div>
                </div>
              )}

              {filteredCodes.length === 0 ? (
                <div className="py-16 text-center text-gray-400">
                  <Tag size={32} className="mx-auto mb-3 opacity-30"/>
                  <p className="text-sm font-bold">{search ? "لا توجد نتائج" : "لا توجد أكواد — أضف كوداً جديداً"}</p>
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {filteredCodes.map(c => (
                    <div key={c.id} className="px-6 py-4 flex items-center gap-4 hover:bg-gray-50 transition">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <code className="text-sm font-black text-gray-900 tracking-wider">{c.id}</code>
                          <StatusBadge active={c.active} expiresAt={c.expiresAt}/>
                          {c.firstOrderOnly && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-600">أول طلب</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                          <span>{formatCodeValue(c)}</span>
                          <span className="text-gray-300">·</span>
                          <span>{formatUsage(c)}</span>
                          {c.scope !== "all" && Array.isArray(c.scope) && (
                            <><span className="text-gray-300">·</span><span className="text-blue-500">{c.scope.length} منتج محدد</span></>
                          )}
                          {c.expiresAt && (
                            <><span className="text-gray-300">·</span>
                            <span className="flex items-center gap-1"><Calendar size={10}/> {c.expiresAt}</span></>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button onClick={() => openEditForm(c)}
                          className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition" title="تعديل">
                          <Edit2 size={15}/>
                        </button>
                        <button onClick={() => setDeleteConfirm(c.id)}
                          className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition" title="حذف">
                          <Trash2 size={15}/>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* ملاحظة الأولوية */}
            <div className="bg-blue-50 border border-blue-100 rounded-2xl p-5">
              <h3 className="text-sm font-black text-blue-800 mb-3 flex items-center gap-2">
                <AlertCircle size={15}/> ترتيب الأولوية عند تطبيق الخصومات
              </h3>
              <div className="space-y-2 text-xs text-blue-700 font-medium">
                {[
                  "كود شحن مجاني — يلغي تكلفة الشحن دائماً",
                  "شحن مجاني الباقة (bundleFreeShipping في المنتج) — مستقل تماماً",
                  "حد الشحن المجاني العام (الطلبات فوق X ج.م) — يُطبَّق تلقائياً",
                  "كود خصم نسبة% أو مبلغ ثابت — يُطبَّق على المنتجات المحددة في نطاقه",
                  "خصم الباقة (bundleDiscount في المنتج) — مستقل ولا يتجمع مع كود الخصم%",
                ].map((t, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="w-5 h-5 bg-blue-200 text-blue-800 rounded-full flex items-center justify-center font-black text-[10px] shrink-0">{i + 1}</span>
                    <span>{t}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
