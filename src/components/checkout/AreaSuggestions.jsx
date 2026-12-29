"use client";

// ============================================
// 🔎 AREA SUGGESTIONS — اقتراحات المنطقة + المحافظة
// ============================================
//
// حقل المدينة في الشيك آوت وصفحة الطلب اليدوي: اللي بيكتب اسم المنطقة
// بيلاقي اقتراحات من كل محافظات مصر (مش محافظة واحدة)، وكل اقتراح معاه
// محافظته. اختيار اقتراح بيكتب اسم المنطقة ويحدد المحافظة، والمحافظة
// تفضل قابلة للتعديل زي أي حقل نصي.
//
// البحث على السيرفر لأن الفهرس كبير، والكتابة بتتأخر 250ms. المسار
// بيتحدد من اللي بيستخدم المكوّن:
//   - الشيك آوت: /api/bosta/area-search (عام، من غير معرّفات بوسطة)
//   - الطلب اليدوي: /api/admin/bosta/area-search (أدمن، بيرجّع المعرّفات)
// لو الخدمة وقعت أو مفيش نتائج، القايمة بتختفي والحقل يفضل نص حر عادي من
// غير أي رسالة خطأ.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { isLatinQuery, translateAreaQuery } from "@/lib/areaQueryAliases";

const SEARCH_DELAY_MS = 250;
export const DEFAULT_AREA_SEARCH_ENDPOINT = "/api/admin/bosta/area-search";
const MIN_QUERY = 2;
const CLOSE_DELAY_MS = 150;
// عدد المناطق بقواعد العدد العربية: منطقة واحدة، منطقتان، ٣-١٠ مناطق، ١١+ منطقة.
export function areaCountLabel(count) {
  const n = Number(count) || 0;
  if (n === 1) return "منطقة واحدة";
  if (n === 2) return "منطقتان";
  if (n >= 3 && n <= 10) return `${n} مناطق`;
  return `${n} منطقة`;
}
export const AREA_CLOSE_LABEL = "إغلاق";
export const AREA_CONFIRM_LABEL = "تأكيد النص المكتوب";
export const AREA_OTHER_GOVERNORATE_NOTE = "اختيار مدينة من محافظة أخرى سيغيّر المحافظة";
const RESULT_TTL_MS = 10 * 60 * 1000;
const resultsByQuery = new Map(); // query -> { at, areas }

export function resetAreaSearchCache() {
  resultsByQuery.clear();
}

function readCached(query) {
  const entry = resultsByQuery.get(query);
  if (!entry) return null;
  if (Date.now() - entry.at > RESULT_TTL_MS) {
    resultsByQuery.delete(query);
    return null;
  }
  return entry;
}

export function useAreaSearch({
  value = "",
  onPick,
  onConfirm,
  endpoint = DEFAULT_AREA_SEARCH_ENDPOINT,
  fallbackEndpoint = "",
  governorate = "",
  limit = 0,
} = {}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState({ query: "", areas: [] });
  const containerRef = useRef(null);
  const [highlight, setHighlight] = useState(-1);
  // اتجاه الفتح: تحت الحقل افتراضيًا، وفوقه لو مفيش مساحة كافية تحت
  // (كيبورد الموبايل بيغطي القايمة، فالعميل ما يشوفش الاقتراحات).
  const [dropUp, setDropUp] = useState(false);
  const onPickRef = useRef(onPick);
  const onConfirmRef = useRef(onConfirm);
  const closeTimerRef = useRef(null);

  useEffect(() => {
    onPickRef.current = onPick;
    onConfirmRef.current = onConfirm;
  }, [onPick, onConfirm]);

  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    [],
  );

  // قياس المساحة المتاحة وقت الفتح: أقل من 320px تحت = نفتح فوق.
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const box = containerRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setDropUp(spaceBelow < 320 && spaceAbove > spaceBelow);
  }, [open, governorate, limit]);

  const query = String(value || "").trim();
  const active = query.length >= MIN_QUERY;
  // النص اللي بنبحث بيه: لو جاي إنجليزي من تعبئة تلقائية (Cairo) بنترجمه
  // للعربي، لكن اللي في الحقل واللي بيتحفظ على الطلب بيفضل زي ما العميل
  // شايفه.
  const searchQuery = translateAreaQuery(query);
  const cacheKey = `${endpoint}|${searchQuery}|${governorate}|${limit}`;

  useEffect(() => {
    if (!active) return undefined;
    const cached = readCached(cacheKey);
    if (cached) {
      setResult({ query: cacheKey, areas: cached.areas });
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      const buildUrl = (base) => {
        const params = new URLSearchParams({ q: searchQuery });
        if (governorate) params.set("governorate", governorate);
        if (limit > 0) params.set("limit", String(limit));
        return `${base}?${params.toString()}`;
      };
      const load = (base) =>
        fetch(buildUrl(base), { headers: { Accept: "application/json" } }).then((response) =>
          response.ok ? response.json() : Promise.reject(new Error("http")),
        );
      load(endpoint)
        // مسار الأدمن ممكن يرفض (صلاحية/خدمة واقعة): بنجرب المسار العام
        // عشان القايمة ما تختفيش على الموظف.
        .catch(() => (fallbackEndpoint ? load(fallbackEndpoint) : Promise.reject(new Error("http"))))
        .then((data) => {
          if (cancelled) return;
          const areas = Array.isArray(data?.areas) ? data.areas : null;
          if (!areas) return; // فشل صامت: الحقل يفضل نص حر
          resultsByQuery.set(cacheKey, { at: Date.now(), areas });
          setResult({ query: cacheKey, areas });
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, cacheKey, endpoint, fallbackEndpoint, governorate, limit, searchQuery]);

  // نتايج استعلام قديم ما تظهرش للحقل الجديد
  const areas = result.query === cacheKey ? result.areas : [];
  const items = useMemo(() => (active ? (limit > 0 ? areas.slice(0, limit) : areas) : []), [active, areas, limit]);
  const visible = open && (loading || items.length > 0);

  // إغلاق من أي لمسة/ضغطة برّه الحقل والقايمة (مش بس blur بمؤقت). النص
  // بيفضل زي ما هو، والحقل بيفتح تاني بالضغط بنفس الاقتراحات.
  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const onDown = (event) => {
      const box = containerRef.current;
      if (box && event.target instanceof Node && box.contains(event.target)) return;
      setOpen(false);
      setHighlight(-1);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("touchstart", onDown, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("touchstart", onDown, true);
    };
  }, [open]);

  // صف "إغلاق": بيقفل القايمة من غير ما يأكّد أي نص ولا يغيّره.
  // علامة التأكيد جوه الحقل: بتقفل القايمة وتفضّي الكيبورد، والنص يفضل زي ما هو
  // وبيتحسب نص العميل نفسه.
  const close = () => {
    setOpen(false);
    setHighlight(-1);
    try {
      containerRef.current?.querySelector("input")?.blur();
    } catch {
      /* ignore */
    }
  };

  const confirmText = () => {
    onConfirmRef.current?.(query);
    close();
  };

  const pick = (area) => {
    onPickRef.current?.(area);
    setOpen(false);
    setHighlight(-1);
  };

  const inputProps = {
    // تعبئة تلقائية من مواقع تانية بتكتب "Cairo" في الحقل وتخفي القايمة،
    // فبنقفل الـautocomplete، ولو النص إنجليزي بنحدده كله عند الوقوف عليه
    // عشان العميل يكتب فوقه على طول.
    autoComplete: "off",
    autoCorrect: "off",
    autoCapitalize: "off",
    spellCheck: false,
    "data-form-type": "other",
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": visible,
    onFocus: (event) => {
      setOpen(true);
      // على الموبايل: الحقل يتوسّط الشاشة قبل ما الكيبورد يفتح، فيفضل
      // الحقل والقايمة اللي تحته/فوقه في المساحة الظاهرة.
      try {
        if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 640px)")?.matches) {
          containerRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
        }
      } catch {
        /* بعض المتصفحات بترفض الخيارات دي */
      }
      if (event?.target && isLatinQuery(event.target.value)) {
        try {
          event.target.select();
        } catch {
          /* بعض المتصفحات بترفض select */
        }
      }
    },
    // بعد الاختيار الحقل بيفضل واقف عليه الفوكس، فرجوع العميل ليه بالضغط أو
    // بالكتابة ما بيطلعش onFocus تاني. بنفتح القايمة من الضغط والكتابة كمان.
    onClick: () => setOpen(true),
    onInput: () => setOpen(true),
    onBlur: () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
    },
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        if (open) {
          setOpen(false);
          setHighlight(-1);
        }
        return;
      }
      if (event.key === "ArrowDown") {
        setOpen(true);
        event.preventDefault();
        setHighlight((current) => (items.length ? Math.min(items.length - 1, current + 1) : -1));
        return;
      }
      if (event.key === "ArrowUp") {
        if (!visible) return;
        event.preventDefault();
        setHighlight((current) => Math.max(-1, current - 1));
        return;
      }
      if (event.key === "Enter" && visible && highlight >= 0 && items[highlight]) {
        event.preventDefault();
        event.stopPropagation();
        pick(items[highlight]);
      }
    },
  };

  return {
    inputProps,
    containerRef,
    confirmProps: {
      visible: visible && query.length > 0,
      onConfirm: confirmText,
    },
    panelProps: {
      dropUp,
      open: visible,
      onClose: close,
      loading,
      items,
      highlight,
      onPick: pick,
      onHighlight: setHighlight,
    },
  };
}

export default function AreaSuggestions({
  open,
  dropUp = false,
  loading = false,
  items = [],
  highlight = -1,
  onPick,
  onHighlight,
  // inline: القايمة جوه تدفق الصفحة (بتزق اللي تحتها) بدل ما تطفو فوقه، فمفيش
  // حاجة بتتغطى. بتتمرر لمكانها لو الكيبورد هيغطيها.
  inline = false,
  governorateLabel = "",
  // المحافظة المختارة الآن: لو في اقتراح من محافظة تانية بنعرض التنبيه.
  selectedGovernorate = "",
  onClose,
}) {
  const listRef = useRef(null);
  const panelRef = useRef(null);
  const [atBottom, setAtBottom] = useState(false);

  useEffect(() => {
    setAtBottom(false);
  }, [items]);

  const shown = open && (loading || items.length > 0);
  useEffect(() => {
    if (!inline || !shown) return;
    const node = panelRef.current;
    if (!node || typeof node.scrollIntoView !== "function") return;
    try {
      node.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch {
      node.scrollIntoView();
    }
  }, [inline, shown, items.length]);

  if (!open) return null;
  const showSkeleton = loading && items.length === 0;
  if (!showSkeleton && items.length === 0) return null;

  const handleScroll = () => {
    const node = listRef.current;
    if (!node) return;
    setAtBottom(node.scrollTop + node.clientHeight >= node.scrollHeight - 4);
  };

  const showOtherGovNote =
    !showSkeleton &&
    Boolean(selectedGovernorate) &&
    items.some((area) => area?.governorate && area.governorate !== selectedGovernorate);

  const showFade = items.length > 6 && !atBottom;

  return (
    // لوحة متصلة بالحقل: الحقل بس هو اللي عليه الحد الأزرق، والقايمة بيضاء
    // بحد رمادي رفيع وظل خفيف، ملزوقة في الحقل من غير فراغ.
    <div
      ref={panelRef}
      dir="rtl"
      data-testid="area-suggest-panel"
      className={
        inline
          ? "area-suggest-panel mt-1 max-h-[60vh] scroll-mb-24 overflow-y-auto"
          : `area-suggest-panel absolute inset-x-0 z-40 max-h-[60vh] overflow-y-auto ${dropUp ? "bottom-full mb-1" : "top-full"}`
      }
    >
      <div className={`overflow-hidden bg-white shadow-[0_10px_24px_-16px_rgba(15,23,42,0.25)] ${inline ? "rounded-xl border border-gray-300" : "rounded-b-xl border border-t-0 border-gray-300"}`}>
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-2">
          <span className="truncate text-[12px] font-medium text-gray-400">{governorateLabel || "كل المحافظات"}</span>
          <span className="shrink-0 text-[12px] text-gray-400">{showSkeleton ? "" : areaCountLabel(items.length)}</span>
        </div>

        <div className="relative">
          <div
            ref={listRef}
            onScroll={handleScroll}
            role="listbox"
            aria-label="مناطق بوسطة"
            className="area-suggest-list max-h-[288px] divide-y divide-gray-50 overflow-y-auto overscroll-contain"
          >
            {showSkeleton
              ? [0, 1, 2].map((row) => (
                  <div key={row} className="px-4 py-3">
                    <div className="h-3.5 w-2/3 animate-pulse rounded bg-gray-100" />
                  </div>
                ))
              : items.map((area, index) => (
                  <button
                    key={`${area.name}-${area.governorate}-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === highlight}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onPick?.(area)}
                    onMouseEnter={() => onHighlight?.(index)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-right transition-colors ${
                      index === highlight ? "bg-blue-50" : "bg-white"
                    }`}
                  >
                    <span className="truncate text-[13px] font-medium text-gray-800">{area.name}</span>
                    <span className="shrink-0 truncate text-[12px] text-gray-400">
                      {area.governorate}
                      {area.zone && area.zone !== area.name ? ` • ${area.zone}` : ""}
                    </span>
                  </button>
                ))}
          </div>
          {showFade ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white via-white/85 to-transparent" />
          ) : null}
        </div>

        {showOtherGovNote ? (
          <div
            data-testid="area-other-governorate-note"
            className="border-t border-gray-100 bg-amber-50 px-4 py-2 text-[12px] text-amber-700"
          >
            {AREA_OTHER_GOVERNORATE_NOTE}
          </div>
        ) : null}

        {inline && onClose ? (
          <button
            type="button"
            data-testid="area-suggest-close"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onClose}
            className="w-full border-t border-gray-100 bg-white px-4 py-3 text-center text-[13px] font-semibold text-gray-600"
          >
            {AREA_CLOSE_LABEL}
          </button>
        ) : null}

        <div className="border-t border-gray-100 bg-gray-50/70 px-4 py-2 text-[12px] text-gray-400">
          اكتب حرفين على الأقل — النتائج من كل المحافظات
        </div>
      </div>
    </div>
  );
}

// علامة صح جوه حقل المدينة (الطرف الأخير): بتظهر والقايمة مفتوحة وفي نص مكتوب.
// لونها أخضر متوسط (#16a34a) — لون الحقل ده تحديدًا، مش لون أيقونات الموقع.
export function AreaConfirmButton({ visible, onConfirm }) {
  if (!visible) return null;
  return (
    <button
      type="button"
      data-testid="area-confirm"
      aria-label={AREA_CONFIRM_LABEL}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onConfirm}
      className="absolute left-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-gray-100 text-[#16a34a]"
    >
      <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 10.5l4 4 8-9" />
      </svg>
    </button>
  );
}
