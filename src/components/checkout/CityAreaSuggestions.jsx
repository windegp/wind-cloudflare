"use client";

// ============================================
// 🔎 CHECKOUT CITY AREA FIELD — اقتراحات مناطق بوسطة في الشيك آوت
// ============================================
//
// قائمة اقتراحات اختيارية فوق حقل المدينة النصي. العميل بيكتب أي حاجة
// ويكمّل عادي؛ ولو اختار منطقة من القائمة بيتكتب اسمها العربي في نفس
// الحقل النصي (name="city"). مفيش معرّفات بتتخزن ومفيش تغيير في حفظ
// الطلب أو التسعير.
//
// لو بوسطة مش متاحة أو النداء فشل، القائمة بتختفي والحقل يفضل نص حر
// عادي من غير أي رسالة خطأ. ولو مفيش نتائج مطابقة للكتابة، القائمة
// بتختفي برضه — مفيش رسالة "المنطقة مش موجودة".
//
// الشكل: أبيض، بسيط، حواف ناعمة، ظل خفيف، سطر تاني باهت لاسم الحي،
// شريط تمرير ظاهر، وتدرّج أبيض تحت لما فيه اختيارات تحتاج نزول.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { governorateCityId, searchAreas } from "@/lib/bostaAreaSearch";

// القايمة بتتكاش في ذاكرة الصفحة لكل مدينة: التنقل بين الحقول أو تغيير
// الكتابة مايعملش نداء تاني.
const AREA_CLIENT_TTL_MS = 30 * 60 * 1000;
const CLOSE_DELAY_MS = 150;
const areasByCity = new Map(); // cityId -> { areas, at }

function readCachedAreas(cityId) {
  const entry = areasByCity.get(cityId);
  if (!entry) return null;
  if (Date.now() - entry.at > AREA_CLIENT_TTL_MS) {
    areasByCity.delete(cityId);
    return null;
  }
  return entry.areas;
}

export function resetCheckoutAreaCache() {
  areasByCity.clear();
}

// ============================================================
// الهوك: بيدير الجلب والفلترة والكيبورد، ويرجّع خصائص للحقل واللوحة
// ============================================================
export function useCityAreaSuggestions({ governorate, value, onPick }) {
  const cityId = governorateCityId(governorate);
  const [engaged, setEngaged] = useState(false);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState({ cityId: null, areas: null });
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const pickedRef = useRef("");
  const onPickRef = useRef(onPick);
  const closeTimerRef = useRef(null);
  const previousCityRef = useRef(cityId);

  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, []);

  // قايمة المدينة الحالية بس — قايمة محافظة تانية ماتظهرش لحظة التبديل.
  const areas = loaded.cityId === cityId ? loaded.areas : null;

  useEffect(() => {
    if (!engaged || !cityId) return undefined;
    const cached = readCachedAreas(cityId);
    if (cached) {
      setLoaded({ cityId, areas: cached });
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/bosta/areas?cityId=${encodeURIComponent(cityId)}`, {
      headers: { Accept: "application/json" },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.areas) ? data.areas : null;
        if (!list) return; // فشل صامت: الحقل يفضل نص حر
        areasByCity.set(cityId, { areas: list, at: Date.now() });
        setLoaded({ cityId, areas: list });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [engaged, cityId]);

  // تغيير المحافظة: القايمة بتتبدّل، والاختيار القديم بيتشال لأنه بقى
  // من محافظة تانية. النص الحر اللي العميل كتبه بيفضل زي ما هو.
  useEffect(() => {
    if (previousCityRef.current === cityId) return;
    previousCityRef.current = cityId;
    setOpen(false);
    setHighlight(-1);
    if (pickedRef.current && value === pickedRef.current) {
      pickedRef.current = "";
      onPickRef.current?.("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cityId]);

  const { items, truncated } = useMemo(() => searchAreas(areas, value), [areas, value]);
  const visible = open && Boolean(cityId) && (loading || items.length > 0);

  const pick = (area) => {
    pickedRef.current = area.name;
    onPickRef.current?.(area.name);
    setOpen(false);
    setHighlight(-1);
  };

  const inputProps = {
    role: "combobox",
    autoComplete: "off",
    "aria-autocomplete": "list",
    "aria-expanded": visible,
    onFocus: () => {
      setEngaged(true);
      setOpen(true);
    },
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
        setEngaged(true);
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
      // Enter بيختار الاقتراح المظلل وبس. من غيره بيسيب الحدث للفورم
      // عشان ينقل للحقل اللي بعده زي ما هو.
      if (event.key === "Enter" && visible && highlight >= 0 && items[highlight]) {
        event.preventDefault();
        event.stopPropagation();
        pick(items[highlight]);
      }
    },
  };

  return {
    inputProps,
    panelProps: {
      open: visible,
      loading,
      items,
      highlight,
      truncated,
      governorate,
      onPick: pick,
      onHighlight: setHighlight,
    },
  };
}

// ============================================================
// اللوحة: عرض بس — أبيض، بسيط، RTL
// ============================================================
export default function CityAreaSuggestions({
  open,
  loading = false,
  items = [],
  highlight = -1,
  truncated = false,
  governorate = "",
  onPick,
  onHighlight,
}) {
  const listRef = useRef(null);
  const [atBottom, setAtBottom] = useState(false);

  useEffect(() => {
    setAtBottom(false);
  }, [items]);

  if (!open) return null;

  // مفيش اقتراحات ومفيش تحميل: اللوحة بتختفي خالص — مفيش صندوق أبيض فاضي
  // ومفيش أي رسالة "مش موجودة". العميل بيكمل كتابة عادي.
  const showSkeleton = loading && items.length === 0;
  if (!showSkeleton && items.length === 0) return null;

  const handleScroll = () => {
    const node = listRef.current;
    if (!node) return;
    setAtBottom(node.scrollTop + node.clientHeight >= node.scrollHeight - 4);
  };

  // تدرّج تحت لما لسه فيه اختيارات مش ظاهرة، وبيبعد لما العميل يوصل لآخر القايمة.
  const showFade = items.length > 6 && !atBottom;

  return (
    <div
      dir="rtl"
      className="absolute inset-x-0 top-full z-40 mt-2 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-[0_18px_44px_-16px_rgba(15,23,42,0.28)]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-2">
        <span className="truncate text-[11px] font-medium text-gray-400">مناطق {governorate}</span>
        <span className="shrink-0 text-[10px] text-gray-300">اقتراحات اختيارية</span>
      </div>

      <div className="relative">
        <div
          ref={listRef}
          onScroll={handleScroll}
          role="listbox"
          aria-label={`مناطق ${governorate}`}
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
                  key={`${area.name}-${index}`}
                  type="button"
                  role="option"
                  aria-selected={index === highlight}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onPick?.(area)}
                  onMouseEnter={() => onHighlight?.(index)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-right transition-colors ${
                    index === highlight ? "bg-gray-50" : "bg-white"
                  }`}
                >
                  <span className="truncate text-[13px] font-medium text-gray-800">{area.name}</span>
                  {area.zone ? (
                    <span className="shrink-0 truncate text-[11px] text-gray-400">{area.zone}</span>
                  ) : null}
                </button>
              ))}
        </div>
        {showFade ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white via-white/85 to-transparent" />
        ) : null}
      </div>

      {truncated ? (
        <div className="border-t border-gray-100 bg-gray-50/70 px-4 py-2 text-[11px] text-gray-400">
          اكتب اسم المنطقة لتصفية النتائج
        </div>
      ) : null}
    </div>
  );
}
