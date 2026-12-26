"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getDb } from "@/lib/firebase";
import { collection, getDocs, limit, query } from "firebase/firestore/lite";
import { adminFetch } from "@/lib/adminFetch";
import {
  Plus,
  Edit2,
  Trash2,
  Save,
  X,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Star,
  Bell,
  Search,
} from "@/components/icons-extra";
import {
  AUDIENCES,
  DEFAULT_DURATION_DAYS,
  GAME_PRIZE_TYPES,
  MAX_DURATION_DAYS,
  NOTIFICATION_TYPES,
  clampEndToMax,
  defaultSchedule,
  formatNotificationTime,
  isLive,
  typeMeta,
  validateNotification,
} from "@/lib/notifications";
import NotificationItem from "@/components/notifications/NotificationItem";

export const dynamic = "force-dynamic";

const ERROR_LABELS = {
  invalid_notification: "بيانات الإشعار غير صحيحة.",
  invalid_type: "اختر نوع الإشعار.",
  title_required: "العنوان مطلوب.",
  title_too_long: "العنوان أطول من المسموح (120 حرفًا).",
  body_required: "النص مطلوب.",
  body_too_long: "النص أطول من المسموح (500 حرف).",
  invalid_image_url: "رابط الصورة لازم يبدأ بـ http أو https.",
  invalid_audience: "اختر الجمهور.",
  invalid_starts_at: "تاريخ البداية غير صحيح.",
  invalid_ends_at: "تاريخ النهاية غير صحيح.",
  invalid_dates: "النهاية لازم تكون بعد البداية.",
  duration_too_long: `أقصى مدة ${MAX_DURATION_DAYS} يومًا.`,
  invalid_order: "الترتيب لازم يكون رقمًا من 0 إلى 999.",
  invalid_active: "حالة التفعيل غير صحيحة.",
  invalid_pinned: "حالة التثبيت غير صحيحة.",
  cta_url_required: "اكتب لينك الزر أو امسح اسم الزر.",
  cta_label_required: "اكتب اسم الزر أو امسح اللينك.",
  cta_label_too_long: "اسم الزر أطول من 40 حرفًا.",
  invalid_cta_url: "لينك الزر لازم يبدأ بـ http أو https أو /.",
  invalid_discount_code: "كود الخصم: حروف إنجليزية وأرقام و - أو _ فقط (3 إلى 40).",
  invalid_prize_type: "اختر نوع الجائزة.",
  invalid_prize_value: "قيمة الجائزة غير صحيحة.",
  prize_product_required: "اختر المنتج الخاص بالجائزة.",
  invalid_prize_duration: "مدة الجائزة من 1 إلى 30 يومًا.",
};

function toLocalInput(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function emptyForm() {
  const schedule = defaultSchedule();
  return {
    id: null,
    type: "offer",
    title: "",
    body: "",
    imageUrl: "",
    ctaLabel: "",
    ctaUrl: "",
    discountCode: "",
    audience: "all",
    startsAt: schedule.startsAt,
    endsAt: schedule.endsAt,
    pinned: false,
    active: true,
    order: 100,
    game: { prizeType: "percent", value: 10, productId: "", durationDays: DEFAULT_DURATION_DAYS },
  };
}

function statusOf(notification) {
  if (!notification.active) return { label: "موقوف", className: "bg-gray-100 text-gray-600" };
  if (isLive(notification)) return { label: "نشط الآن", className: "bg-green-100 text-green-700" };
  if (Date.parse(notification.startsAt) > Date.now()) return { label: "مجدول", className: "bg-amber-100 text-amber-800" };
  return { label: "منتهي", className: "bg-red-50 text-red-700" };
}

export default function AdminNotificationsPage() {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await adminFetch("/api/admin/notifications", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok || !result?.success) throw new Error(result?.error || "load_failed");
      setNotifications(Array.isArray(result.notifications) ? result.notifications : []);
    } catch {
      setError("تعذر تحميل الإشعارات. تأكد من الصلاحية وجرب تاني.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // المنتجات تُقرأ من المتصفح (قراءة عامة) لاختيار منتج الجائزة
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snapshot = await getDocs(query(collection(getDb(), "products"), limit(1000)));
        if (cancelled) return;
        setProducts(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      } catch {
        // القائمة اختيارية: لو فشلت يبقى حقل المنتج نص حر
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const flash = useCallback((message) => {
    setNotice(message);
    setTimeout(() => setNotice(""), 3500);
  }, []);

  const save = useCallback(async (form) => {
    const validation = validateNotification(form);
    if (validation) {
      setError(ERROR_LABELS[validation] || "بيانات غير صحيحة.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await adminFetch("/api/admin/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: form.id, notification: form }),
      });
      const result = await response.json();
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || "save_failed");
      }
      setEditing(null);
      flash(form.id ? "تم تعديل الإشعار." : "تم إنشاء الإشعار.");
      await load();
    } catch (saveError) {
      const code = String(saveError?.message || "");
      setError(ERROR_LABELS[code] || "تعذر حفظ الإشعار.");
    } finally {
      setSaving(false);
    }
  }, [flash, load]);

  const toggleField = useCallback(async (notification, patch) => {
    setError("");
    try {
      const response = await adminFetch("/api/admin/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: notification.id, ...patch }),
      });
      const result = await response.json();
      if (!response.ok || !result?.success) throw new Error(result?.error || "update_failed");
      await load();
    } catch {
      setError("تعذر تحديث الإشعار.");
    }
  }, [load]);

  const remove = useCallback(async (notification) => {
    if (!window.confirm(`حذف الإشعار «${notification.title}»؟`)) return;
    setError("");
    try {
      const response = await adminFetch(`/api/admin/notifications?id=${encodeURIComponent(notification.id)}`, {
        method: "DELETE",
      });
      const result = await response.json();
      if (!response.ok || !result?.success) throw new Error(result?.error || "delete_failed");
      flash("تم حذف الإشعار.");
      await load();
    } catch {
      setError("تعذر حذف الإشعار.");
    }
  }, [flash, load]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return notifications;
    return notifications.filter((item) =>
      [item.title, item.body, typeMeta(item.type).label]
        .some((value) => String(value || "").toLowerCase().includes(term)),
    );
  }, [notifications, search]);

  const stats = useMemo(() => ({
    total: notifications.length,
    live: notifications.filter((item) => isLive(item)).length,
    paused: notifications.filter((item) => !item.active).length,
    ended: notifications.filter((item) => item.active && Date.parse(item.endsAt) <= Date.now()).length,
  }), [notifications]);

  return (
    <div dir="rtl" className="min-h-screen bg-[#F7F7F8] p-4 md:p-6" style={{ fontFamily: "var(--font-admin), system-ui, sans-serif" }}>
      <div className="mx-auto max-w-6xl">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold text-[#111] md:text-2xl">
              <Bell size={22} strokeWidth={1.8} />
              إشعارات العملاء
            </h1>
            <p className="mt-1 text-[12px] text-gray-500">
              الإشعارات دي هي اللي بتظهر في جرس الموقع. المنتهي والموقوف بيختفي تلقائيًا.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              className="flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-[12px] font-bold text-gray-700 hover:bg-gray-50"
            >
              <RefreshCw size={14} />
              تحديث
            </button>
            <button
              type="button"
              onClick={() => { setError(""); setEditing(emptyForm()); }}
              className="flex items-center gap-2 rounded-lg bg-[#1A1A1A] px-4 py-2 text-[12px] font-bold text-white hover:bg-black"
            >
              <Plus size={14} />
              إشعار جديد
            </button>
          </div>
        </header>

        {notice ? (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-[12px] font-bold text-green-800">
            <CheckCircle2 size={14} />
            {notice}
          </div>
        ) : null}

        {error ? (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-800">
            <AlertCircle size={14} />
            {error}
          </div>
        ) : null}

        <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: "إجمالي", value: stats.total },
            { label: "نشط الآن", value: stats.live },
            { label: "موقوف", value: stats.paused },
            { label: "منتهي", value: stats.ended },
          ].map((card) => (
            <div key={card.label} className="rounded-xl border border-gray-200 bg-white px-4 py-3">
              <div className="text-[11px] font-bold text-gray-500">{card.label}</div>
              <div className="mt-1 text-2xl font-bold text-[#111]">{card.value}</div>
            </div>
          ))}
        </section>

        <div className="mb-3 relative">
          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ابحث في العنوان أو النص أو النوع..."
            className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-[13px] outline-none focus:border-gray-400"
          />
        </div>

        {loading ? (
          <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-[13px] font-bold text-gray-500">
            جاري التحميل…
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white p-10 text-center">
            <p className="text-[13px] font-bold text-gray-600">مفيش إشعارات.</p>
            <p className="mt-1 text-[11.5px] text-gray-400">اضغط «إشعار جديد» وابدأ بأول إشعار للعملاء.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((notification) => {
              const meta = typeMeta(notification.type);
              const status = statusOf(notification);
              return (
                <article
                  key={notification.id}
                  className="rounded-xl border border-gray-200 bg-white p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                          style={{ backgroundColor: `${meta.color}14`, color: meta.color }}
                        >
                          {meta.label}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${status.className}`}>
                          {status.label}
                        </span>
                        {notification.pinned ? (
                          <span className="rounded-full bg-[#EFEFEF] px-2 py-0.5 text-[10px] font-bold text-[#5A5A5A]">
                            مثبّت
                          </span>
                        ) : null}
                        <span className="text-[10.5px] font-bold text-gray-400">
                          {AUDIENCES.find((a) => a.key === notification.audience)?.label || "الكل"}
                        </span>
                      </div>
                      <h2 className="mt-1.5 truncate text-[14px] font-bold text-[#111]">{notification.title}</h2>
                      <p className="mt-0.5 line-clamp-2 text-[12px] leading-6 text-gray-600">{notification.body}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[10.5px] font-semibold text-gray-400">
                        <span>{formatNotificationTime(notification.startsAt)}</span>
                        <span>
                          من {new Date(notification.startsAt).toLocaleDateString("ar-EG")} إلى{" "}
                          {new Date(notification.endsAt).toLocaleDateString("ar-EG")}
                        </span>
                        <span>ترتيب {notification.order}</span>
                        {notification.discountCode ? <bdi dir="ltr">كود {notification.discountCode}</bdi> : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleField(notification, { pinned: !notification.pinned })}
                        title={notification.pinned ? "إلغاء التثبيت" : "تثبيت"}
                        className={`rounded-lg border p-2 ${notification.pinned ? "border-[#1A1A1A] bg-[#1A1A1A] text-white" : "border-gray-300 text-gray-600 hover:bg-gray-50"}`}
                      >
                        <Star size={14} fill={notification.pinned} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleField(notification, { active: !notification.active })}
                        className={`rounded-lg border px-2.5 py-2 text-[11px] font-bold ${notification.active ? "border-gray-300 text-gray-700 hover:bg-gray-50" : "border-green-300 bg-green-50 text-green-700"}`}
                      >
                        {notification.active ? "إيقاف" : "تفعيل"}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setError(""); setEditing({ ...notification, game: notification.game || emptyForm().game }); }}
                        title="تعديل"
                        className="rounded-lg border border-gray-300 p-2 text-gray-600 hover:bg-gray-50"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(notification)}
                        title="حذف"
                        className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {editing ? (
        <NotificationForm
          form={editing}
          products={products}
          saving={saving}
          onChange={setEditing}
          onClose={() => setEditing(null)}
          onSave={() => save(editing)}
        />
      ) : null}
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-bold text-gray-700">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[10.5px] text-gray-400">{hint}</span> : null}
    </label>
  );
}

const inputClass =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-[12.5px] outline-none focus:border-[#1A1A1A]";

function NotificationForm({ form, products, saving, onChange, onClose, onSave }) {
  const set = (patch) => onChange({ ...form, ...patch });
  const setGame = (patch) => onChange({ ...form, game: { ...form.game, ...patch } });
  const needsProduct = form.game?.prizeType === "product" || form.game?.prizeType === "product_discount";

  const previewNotification = useMemo(() => ({
    id: "preview",
    type: form.type,
    title: form.title || "عنوان الإشعار هيظهر هنا",
    body: form.body || "نص الإشعار هيظهر هنا، زي ما العميل هيقراه في الجرس.",
    imageUrl: form.imageUrl,
    ctaLabel: form.ctaLabel,
    ctaUrl: form.ctaUrl,
    discountCode: form.discountCode,
    pinned: form.pinned,
    order: form.order,
    startsAt: form.startsAt,
    endsAt: form.endsAt,
    game: form.type === "game" ? form.game : null,
  }), [form]);

  return (
    <div className="fixed inset-0 z-[1000] flex items-start justify-center overflow-y-auto bg-black/40 p-3 md:p-6">
      <div dir="rtl" className="w-full max-w-5xl rounded-2xl bg-white shadow-2xl" style={{ fontFamily: "var(--font-admin), system-ui, sans-serif" }}>
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h2 className="text-[14px] font-bold text-[#111]">
            {form.id ? "تعديل إشعار" : "إشعار جديد"}
          </h2>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-gray-500 hover:bg-gray-100">
            <X size={16} />
          </button>
        </div>

        <div className="grid gap-5 p-5 md:grid-cols-[1.15fr_0.85fr]">
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <Field label="النوع">
                <select value={form.type} onChange={(event) => set({ type: event.target.value })} className={inputClass}>
                  {NOTIFICATION_TYPES.map((type) => (
                    <option key={type.key} value={type.key}>{type.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="الجمهور">
                <select value={form.audience} onChange={(event) => set({ audience: event.target.value })} className={inputClass}>
                  {AUDIENCES.map((audience) => (
                    <option key={audience.key} value={audience.key}>{audience.label}</option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="العنوان">
              <input
                value={form.title}
                maxLength={120}
                onChange={(event) => set({ title: event.target.value })}
                placeholder="مثال: خصم 20% على تشكيلة الشتاء"
                className={inputClass}
              />
            </Field>

            <Field label="النص">
              <textarea
                value={form.body}
                maxLength={500}
                rows={3}
                onChange={(event) => set({ body: event.target.value })}
                placeholder="جملة أو جملتين واضحين."
                className={inputClass}
              />
            </Field>

            <Field label="صورة (اختياري)" hint="لينك صورة كامل يبدأ بـ https">
              <input
                value={form.imageUrl}
                onChange={(event) => set({ imageUrl: event.target.value })}
                placeholder="https://..."
                className={inputClass}
                dir="ltr"
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="نص الزر (اختياري)">
                <input
                  value={form.ctaLabel}
                  maxLength={40}
                  onChange={(event) => set({ ctaLabel: event.target.value })}
                  placeholder="شوف العرض"
                  className={inputClass}
                />
              </Field>
              <Field label="لينك الزر">
                <input
                  value={form.ctaUrl}
                  onChange={(event) => set({ ctaUrl: event.target.value })}
                  placeholder="/products/... أو https://..."
                  className={inputClass}
                  dir="ltr"
                />
              </Field>
            </div>

            <Field label="كود خصم (اختياري)" hint="بيظهر في الواجهة بزر «انسخ الكود»">
              <input
                value={form.discountCode}
                onChange={(event) => set({ discountCode: event.target.value.toUpperCase() })}
                placeholder="WIND20"
                className={inputClass}
                dir="ltr"
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="يبدأ في">
                <input
                  type="datetime-local"
                  value={toLocalInput(form.startsAt)}
                  onChange={(event) => {
                    const startsAt = fromLocalInput(event.target.value);
                    if (!startsAt) return;
                    set({ startsAt, endsAt: clampEndToMax(startsAt, form.endsAt) });
                  }}
                  className={inputClass}
                />
              </Field>
              <Field label={`ينتهي في (أقصى ${MAX_DURATION_DAYS} يومًا)`}>
                <input
                  type="datetime-local"
                  value={toLocalInput(form.endsAt)}
                  onChange={(event) => {
                    const endsAt = fromLocalInput(event.target.value);
                    if (!endsAt) return;
                    set({ endsAt: clampEndToMax(form.startsAt, endsAt) });
                  }}
                  className={inputClass}
                />
              </Field>
            </div>

            <div className="grid grid-cols-3 items-end gap-3">
              <Field label="ترتيب">
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={form.order}
                  onChange={(event) => set({ order: Number(event.target.value) || 0 })}
                  className={inputClass}
                />
              </Field>
              <label className="flex items-center gap-2 pb-2 text-[12px] font-bold text-gray-700">
                <input type="checkbox" checked={form.pinned} onChange={(event) => set({ pinned: event.target.checked })} className="h-4 w-4 accent-[#1A1A1A]" />
                مثبّت
              </label>
              <label className="flex items-center gap-2 pb-2 text-[12px] font-bold text-gray-700">
                <input type="checkbox" checked={form.active} onChange={(event) => set({ active: event.target.checked })} className="h-4 w-4 accent-[#1A1A1A]" />
                مفعّل
              </label>
            </div>

            {form.type === "game" ? (
              <div className="rounded-xl border border-[#EFE3CE] bg-[#FDFBF7] p-3">
                <div className="mb-2 text-[11.5px] font-bold text-[#6B5A3E]">بيانات اللعبة</div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="نوع الجائزة">
                    <select value={form.game.prizeType} onChange={(event) => setGame({ prizeType: event.target.value })} className={inputClass}>
                      {GAME_PRIZE_TYPES.map((prize) => (
                        <option key={prize.key} value={prize.key}>{prize.label}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={form.game.prizeType === "percent" ? "القيمة %" : "القيمة (ج.م)"}>
                    <input
                      type="number"
                      min={1}
                      value={form.game.value}
                      onChange={(event) => setGame({ value: Number(event.target.value) || 0 })}
                      className={inputClass}
                    />
                  </Field>
                  {needsProduct ? (
                    <Field label="المنتج">
                      <select value={form.game.productId} onChange={(event) => setGame({ productId: event.target.value })} className={inputClass}>
                        <option value="">اختر منتجًا</option>
                        {products.map((product) => (
                          <option key={product.id} value={product.id}>{product.title || product.handle || product.id}</option>
                        ))}
                      </select>
                    </Field>
                  ) : null}
                  <Field label="مدة الجائزة (أيام)">
                    <input
                      type="number"
                      min={1}
                      max={MAX_DURATION_DAYS}
                      value={form.game.durationDays}
                      onChange={(event) => setGame({ durationDays: Number(event.target.value) || 1 })}
                      className={inputClass}
                    />
                  </Field>
                </div>
              </div>
            ) : null}
          </div>

          <div className="md:sticky md:top-4 md:self-start">
            <div className="mb-2 text-[11.5px] font-bold text-gray-700">معاينة حية</div>
            <div className="overflow-hidden rounded-xl border border-gray-200">
              <div className="flex items-center justify-between border-b border-gray-100 bg-[#FCFCFC] px-3 py-2">
                <span className="text-[11px] font-bold text-gray-700">الإشعارات</span>
                <span className="rounded-full bg-[#E11D2E] px-2 py-0.5 text-[9px] font-bold text-white">1</span>
              </div>
              <NotificationItem notification={previewNotification} unread preview />
            </div>
            <p className="mt-2 text-[10.5px] leading-5 text-gray-400">
              ده نفس الكارت اللي العميل هيشوفه في الجرس، بنفس المكوّن.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-[12px] font-bold text-gray-700 hover:bg-gray-50"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="flex items-center gap-2 rounded-lg bg-[#1A1A1A] px-4 py-2 text-[12px] font-bold text-white hover:bg-black disabled:opacity-60"
          >
            <Save size={14} />
            {saving ? "جاري الحفظ…" : "حفظ"}
          </button>
        </div>
      </div>
    </div>
  );
}
