// ============================================
// 🛍️ PRODUCT PICKER — منتقي منتجات لتعديل الطلب
// ============================================
//
// نافذة منبثقة: بحث باسم المنتج → اختيار المنتج → اختيار اللون
// والمقاس من الـ variants → الكمية → تأكيد.
// قراءة المنتجات من المتصفح (كولكشن products مسموح قراءته
// للموظفين). السعر المعروض هو السعر الحالي للعرض فقط؛
// السيرفر يعيد حساب السعر عند الحفظ ولا يثق به.
//
// الاستخدام:
//   <ProductPicker
//     initial={{ productId, productHandle, title, selectedColor, selectedSize, quantity }}
//     onSelect={(line) => ...}   // { productId, productHandle, productTitle, price, image, selectedColor, selectedSize, quantity }
//     onClose={() => ...}
//   />
// initial مملوء = وضع "تغيير اللون/المقاس" لسطر موجود.

"use client";

import React, { useEffect, useMemo, useState } from "react";
import { getDb } from "@/lib/firebase";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from "firebase/firestore/lite";
import { getVariantBehavior } from "@/lib/inventoryHelpers";
import { colorImageFor } from "@/lib/orderEdit";

function toAmount(value) {
  const parsed = Number(String(value ?? 0).replace(/,/g, "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

const money = (value) => `${toAmount(value).toLocaleString("en-EG")} EGP`;

function isColorName(name) {
  const n = String(name || "").toLowerCase().trim();
  return n.includes("color") || n.includes("colour") || n.includes("لون") || n.includes("الوان");
}

function isSizeName(name) {
  const n = String(name || "").toLowerCase().trim();
  return n.includes("size") || n.includes("مقاس") || n.includes("حجم");
}

// مجموعات الخيارات من الـ variants: [{ name, values }] —
// الاسم من product.options أولًا، ثم من أول variant.
function optionGroups(product) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (!variants.length) return [];
  const options = Array.isArray(product?.options) ? product.options : [];
  const names = [
    options[0]?.name || variants[0]?.option1Name || "اللون",
    options[1]?.name || variants[0]?.option2Name || "المقاس",
  ];
  const values = [[], []];
  for (const v of variants) {
    for (let i = 0; i < 2; i++) {
      const val = String(v[`option${i + 1}Value`] || "").trim();
      if (val && !values[i].includes(val)) values[i].push(val);
    }
  }
  return names
    .map((name, i) => ({ name, values: values[i] }))
    .filter((g) => g.values.length > 0);
}

function findVariant(product, color, size) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (!variants.length) return null;
  const c = String(color || "").trim().toLowerCase();
  const s = String(size || "").trim().toLowerCase();
  return (
    variants.find((v) => {
      const first = String(v.option1Value || "").trim().toLowerCase();
      const second = String(v.option2Value || "").trim().toLowerCase();
      return (!c || first === c || second === c) && (!s || first === s || second === s);
    }) || null
  );
}

export default function ProductPicker({ initial = null, onSelect, onClose }) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(null);
  const [choices, setChoices] = useState({});
  const [quantity, setQuantity] = useState(
    Number(initial?.quantity) > 0 ? Number(initial.quantity) : 1,
  );
  const [error, setError] = useState("");

  // وضع "تغيير اللون/المقاس": المنتج محدد مسبقًا من السطر.
  useEffect(() => {
    if (!initial?.productId && !initial?.productHandle) return;
    let cancelled = false;
    (async () => {
      try {
        const db = getDb();
        const id = initial.productId || initial.productHandle;
        const snap = await getDoc(doc(db, "products", id));
        if (cancelled) return;
        if (snap.exists()) {
          const product = { id: snap.id, ...snap.data() };
          setSelected(product);
          applyInitialChoices(product);
        } else {
          // البحث بالـ handle عند غياب المستند بالمعرّف.
          const byHandle = await getDocs(
            query(collection(db, "products"), where("handle", "==", String(id)), limit(1)),
          );
          if (cancelled) return;
          if (!byHandle.empty) {
            const d = byHandle.docs[0];
            const product = { id: d.id, ...d.data() };
            setSelected(product);
            applyInitialChoices(product);
          } else {
            setError("تعذّر العثور على المنتج الأصلي. اختر منتجًا آخر من البحث.");
          }
        }
      } catch (e) {
        if (!cancelled) setError("تعذّر تحميل المنتج. حاول مرة أخرى.");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyInitialChoices = (product) => {
    const groups = optionGroups(product);
    const next = {};
    for (const g of groups) {
      const value = isColorName(g.name)
        ? initial.selectedColor
        : isSizeName(g.name)
          ? initial.selectedSize
          : null;
      if (value && g.values.includes(value)) next[g.name] = value;
      else if (g.values.length === 1) next[g.name] = g.values[0];
    }
    setChoices(next);
  };

  const runSearch = async (term) => {
    const q = String(term || "").trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    setError("");
    try {
      const db = getDb();
      const snap = await getDocs(
        query(
          collection(db, "products"),
          where("title", ">=", q),
          where("title", "<=", q + "\uf8ff"),
          orderBy("title"),
          limit(20),
        ),
      );
      setResults(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch (e) {
      console.error("Product search failed:", e);
      setError("تعذّر البحث. حاول مرة أخرى.");
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const groups = useMemo(
    () => (selected ? optionGroups(selected) : []),
    [selected],
  );

  const chosenColor = useMemo(() => {
    for (const g of groups) {
      if (isColorName(g.name)) return choices[g.name] || "";
    }
    return groups[0] ? choices[groups[0].name] || "" : "";
  }, [groups, choices]);

  const chosenSize = useMemo(() => {
    for (const g of groups) {
      if (isSizeName(g.name)) return choices[g.name] || "";
    }
    return groups[1] ? choices[groups[1].name] || "" : "";
  }, [groups, choices]);

  const variant = useMemo(
    () => (selected ? findVariant(selected, chosenColor, chosenSize) : null),
    [selected, chosenColor, chosenSize],
  );

  const behavior = useMemo(
    () => (variant ? getVariantBehavior(variant.inventoryStatus) : null),
    [variant],
  );

  const availableQty = Number(variant?.quantity);
  const qtyBlocked =
    variant &&
    behavior?.canPurchase &&
    ["IN_STOCK", "LOW_STOCK"].includes(behavior.status) &&
    Number.isFinite(availableQty) &&
    quantity > availableQty;

  const canConfirm =
    Boolean(selected) &&
    groups.every((g) => choices[g.name]) &&
    Boolean(variant) &&
    behavior?.canPurchase === true &&
    !qtyBlocked &&
    Number.isInteger(quantity) &&
    quantity >= 1;

  const handleSelectProduct = (product) => {
    setSelected(product);
    const gs = optionGroups(product);
    const next = {};
    for (const g of gs) {
      if (g.values.length === 1) next[g.name] = g.values[0];
    }
    setChoices(next);
    setError("");
  };

  const handleConfirm = () => {
    if (!canConfirm) return;
    onSelect({
      productId: selected.id,
      productHandle: String(selected.handle || selected.id),
      productTitle: String(selected.title || "منتج"),
      price: toAmount(selected.price),
      image: colorImageFor(selected, chosenColor),
      selectedColor: chosenColor,
      selectedSize: chosenSize,
      quantity,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-lg my-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="font-black text-base text-gray-900">
            {initial ? "تغيير اللون / المقاس" : "إضافة منتج"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-700"
            aria-label="إغلاق"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!initial && (
            <div>
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  runSearch(e.target.value);
                }}
                placeholder="ابحث باسم المنتج… (حرفان على الأقل)"
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060]"
              />
              {searching && (
                <p className="text-xs text-gray-400 mt-2">جارٍ البحث…</p>
              )}
              {results.length > 0 && (
                <div className="mt-2 border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-56 overflow-y-auto">
                  {results.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectProduct(p)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 text-right hover:bg-gray-50 ${
                        selected?.id === p.id ? "bg-green-50" : ""
                      }`}
                    >
                      <span className="w-10 h-10 bg-gray-50 rounded-md border border-gray-200 overflow-hidden shrink-0 flex items-center justify-center">
                        {p.images?.[0] ? (
                          <img src={p.images[0]} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-gray-300 text-xs">لا صورة</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-gray-900 truncate">
                          {p.title || "منتج"}
                        </span>
                        <span className="block text-xs text-gray-500 mt-0.5">
                          {money(p.price)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {search.trim().length >= 2 && !searching && results.length === 0 && (
                <p className="text-xs text-gray-400 mt-2">
                  لا توجد نتائج مطابقة لهذا الاسم.
                </p>
              )}
            </div>
          )}

          {selected && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 bg-gray-50 border border-gray-200 rounded-lg p-3">
                <span className="w-12 h-12 bg-white rounded-md border border-gray-200 overflow-hidden shrink-0 flex items-center justify-center">
                  {selected.images?.[0] ? (
                    <img src={selected.images[0]} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-gray-300 text-xs">لا صورة</span>
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-900 truncate">
                    {selected.title || "منتج"}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">{money(selected.price)}</p>
                </div>
              </div>

              {groups.map((g) => (
                <div key={g.name}>
                  <label className="block text-xs font-bold text-gray-700 mb-1.5">
                    {g.name}
                  </label>
                  <select
                    value={choices[g.name] || ""}
                    onChange={(e) =>
                      setChoices((prev) => ({ ...prev, [g.name]: e.target.value }))
                    }
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white outline-none focus:border-[#008060]"
                  >
                    <option value="">اختر…</option>
                    {g.values.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              {variant && (
                <p className="text-xs font-bold">
                  {behavior?.canPurchase ? (
                    <span className="text-green-700">
                      متوفر
                      {Number.isFinite(availableQty) && availableQty > 0
                        ? ` — باقي ${availableQty}`
                        : ""}
                    </span>
                  ) : (
                    <span className="text-red-600">
                      غير متوفر — لا يمكن إضافة هذا اللون/المقاس
                    </span>
                  )}
                </p>
              )}

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">
                  الكمية
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="w-9 h-9 border border-gray-300 rounded-lg font-black text-gray-700 hover:bg-gray-50"
                  >
                    −
                  </button>
                  <span className="w-10 text-center text-sm font-black">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(100, q + 1))}
                    className="w-9 h-9 border border-gray-300 rounded-lg font-black text-gray-700 hover:bg-gray-50"
                  >
                    +
                  </button>
                </div>
                {qtyBlocked && (
                  <p className="text-xs font-bold text-red-600 mt-2">
                    الكمية المطلوبة أكبر من المتوفر ({availableQty}).
                  </p>
                )}
              </div>
            </div>
          )}

          {error && (
            <p className="text-xs font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
        </div>

        <div className="flex gap-2 px-5 py-4 border-t border-gray-100">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg text-sm font-bold text-gray-700 hover:bg-gray-50"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canConfirm}
            className="flex-1 px-4 py-2.5 bg-[#008060] text-white rounded-lg text-sm font-bold hover:bg-[#006e52] disabled:bg-gray-300 disabled:cursor-not-allowed"
          >
            {initial ? "استبدال السطر" : "إضافة للطلب"}
          </button>
        </div>
      </div>
    </div>
  );
}
