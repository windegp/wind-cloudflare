"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { X, Search as SearchIcon } from "@/components/icons-extra";

// بحث المنتجات في الهيدر: أوفرلاي على الموبايل ولوحة في النص على الديسكتوب.
// البحث بيتم في السيرفر (/api/search) والنتايج بتفتح صفحة المنتج.
export default function HeaderSearch({ open, onClose }) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState(false);
  const [mounted, setMounted] = useState(false);

  // البورتال ضروري: النافبار فيه transform، وده بيكسر position: fixed
  // جواه، فالأوفرلاي لازم يترسم على body مباشرة.
  useEffect(() => { setMounted(true); }, []);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setTouched(false);
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const q = term.trim();
    if (q.length < 2) { setResults([]); setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        setResults(Array.isArray(body?.results) ? body.results : []);
        setTouched(true);
      } catch (_) {
        if (!cancelled) { setResults([]); setTouched(true); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [term, open]);

  if (!open || !mounted) return null;

  return createPortal((
    <div className="fixed inset-0 z-[10000]" dir="rtl">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true"></div>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="البحث في المنتجات"
        className="absolute inset-x-0 top-0 bg-white md:inset-x-auto md:left-1/2 md:top-[10vh] md:-translate-x-1/2 md:w-[640px] md:rounded-2xl md:shadow-xl max-h-[100dvh] md:max-h-[70vh] flex flex-col"
      >
        <div className="flex items-center gap-3 border-b border-[#EBEBEB] px-4 py-3">
          <SearchIcon size={20} strokeWidth={1.5} className="text-black/50 shrink-0" />
          <input
            ref={inputRef}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            type="text"
            inputMode="search"
            placeholder="ابحث عن منتج"
            aria-label="ابحث عن منتج"
            className="flex-1 min-w-0 bg-transparent outline-none text-[15px] text-[#1A1A1A] placeholder:text-black/40"
          />
          <button type="button" onClick={onClose} aria-label="إغلاق البحث" className="p-2 -m-1 text-black/60 hover:text-[#1A1A1A]">
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain">
          {loading && <p className="px-4 py-6 text-sm text-black/50">جارٍ البحث…</p>}
          {!loading && term.trim().length < 2 && (
            <p className="px-4 py-6 text-sm text-black/50">اكتب حرفين على الأقل للبحث.</p>
          )}
          {!loading && touched && results.length === 0 && term.trim().length >= 2 && (
            <p className="px-4 py-6 text-sm text-black/50">لا توجد نتائج لـ «{term.trim()}».</p>
          )}
          <ul className="divide-y divide-[#F2F2F2]">
            {results.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/products/${item.handle}`}
                  onClick={onClose}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-[#FAFAFA]"
                >
                  {item.image ? (
                    <img src={item.image} alt="" className="h-14 w-14 rounded-lg object-cover bg-[#F5F5F5]" loading="lazy" />
                  ) : (
                    <span className="h-14 w-14 rounded-lg bg-[#F5F5F5]" aria-hidden="true" />
                  )}
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14px] font-semibold text-[#1A1A1A] truncate">{item.title}</span>
                    {item.price > 0 && (
                      <span className="block text-[13px] text-black/60 mt-1">
                        {item.price.toLocaleString("ar-EG")} ج.م
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  ), document.body);
}
