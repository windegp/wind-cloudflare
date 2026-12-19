"use client";

import { useMemo, useState } from "react";

// اختيار منتجات «قد يعجبك أيضاً» في إيميل تأكيد الطلب: قايمة مرتبة بحد أقصى
// ستة منتجات، بتُخزَّن كـhandles مفصولة بفواصل (نفس نمط باقي اختيارات المنتجات).
const MAX_PICKS = 6;

function handleOf(product) {
  return String(product?.seo?.handle || product?.handle || product?.id || "").trim();
}

export default function EmailRecommendationPicker({
  products = [],
  value = "",
  onChange,
  max = MAX_PICKS,
  disabled = false,
}) {
  const [query, setQuery] = useState("");

  const handles = useMemo(
    () => String(value || "").split(",").map((h) => h.trim()).filter(Boolean),
    [value],
  );

  const byHandle = useMemo(() => {
    const map = new Map();
    for (const product of products) {
      const handle = handleOf(product);
      if (handle && !map.has(handle.toLowerCase())) map.set(handle.toLowerCase(), product);
    }
    return map;
  }, [products]);

  const selected = handles.map((handle) => ({
    handle,
    product: byHandle.get(handle.toLowerCase()) || null,
  }));

  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    const taken = new Set(handles.map((h) => h.toLowerCase()));
    return products
      .filter((product) => {
        const handle = handleOf(product);
        if (!handle || taken.has(handle.toLowerCase())) return false;
        if (!term) return true;
        return String(product.title || "").toLowerCase().includes(term) || handle.toLowerCase().includes(term);
      })
      .slice(0, 12);
  }, [products, query, handles]);

  const commit = (next) => onChange?.(next.slice(0, max).join(", "));

  const add = (product) => {
    const handle = handleOf(product);
    if (!handle || handles.length >= max) return;
    commit([...handles, handle]);
  };

  const remove = (index) => commit(handles.filter((_, i) => i !== index));

  const move = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= handles.length) return;
    const next = [...handles];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-600">
          المنتجات المختارة ({handles.length}/{max}) — بالترتيب
        </p>
        {handles.length > 0 && !disabled && (
          <button type="button" onClick={() => commit([])}
            className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer">
            مسح الكل
          </button>
        )}
      </div>

      {selected.length === 0 ? (
        <p className="text-[11px] text-gray-400 border border-dashed border-gray-200 rounded-lg p-3 text-center">
          لا توجد منتجات مختارة — سيتم استخدام الاختيار الافتراضي.
        </p>
      ) : (
        <ul className="space-y-2">
          {selected.map(({ handle, product }, index) => (
            <li key={handle} className="flex items-center gap-2 border border-gray-200 rounded-lg p-2 bg-white">
              {product?.images?.[0]
                ? <img src={product.images[0]} alt="" className="w-8 h-8 rounded object-cover border border-gray-200" />
                : <div className="w-8 h-8 rounded bg-gray-200" />}
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold line-clamp-1">{product?.title || handle}</p>
                <p className="text-[10px] text-gray-400" dir="ltr">{handle}</p>
              </div>
              {!disabled && (
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => move(index, -1)} disabled={index === 0}
                    className="w-7 h-7 rounded border border-gray-200 text-xs disabled:opacity-30 cursor-pointer">↑</button>
                  <button type="button" onClick={() => move(index, 1)} disabled={index === selected.length - 1}
                    className="w-7 h-7 rounded border border-gray-200 text-xs disabled:opacity-30 cursor-pointer">↓</button>
                  <button type="button" onClick={() => remove(index)}
                    className="w-7 h-7 rounded border border-red-200 text-red-600 text-xs cursor-pointer">✕</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {!disabled && (
        <div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن منتج لإضافته…"
            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-gray-400"
          />
          <div className="max-h-52 overflow-y-auto custom-scrollbar border border-gray-200 rounded-lg mt-2 divide-y divide-gray-100">
            {results.length === 0 ? (
              <p className="text-[11px] text-gray-400 p-3 text-center">لا توجد نتائج.</p>
            ) : results.map((product) => {
              const handle = handleOf(product);
              const full = handles.length >= max;
              return (
                <button
                  key={handle}
                  type="button"
                  onClick={() => add(product)}
                  disabled={full}
                  className="w-full flex items-center gap-2 p-2 text-right hover:bg-gray-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  {product.images?.[0]
                    ? <img src={product.images[0]} alt="" className="w-8 h-8 rounded object-cover border border-gray-200" />
                    : <div className="w-8 h-8 rounded bg-gray-200" />}
                  <span className="flex-1 min-w-0">
                    <span className="block text-xs font-bold line-clamp-1">{product.title}</span>
                    <span className="block text-[10px] text-gray-400" dir="ltr">{handle}</span>
                  </span>
                  <span className="text-[11px] font-bold text-emerald-700">{full ? "اكتمل العدد" : "إضافة +"}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
