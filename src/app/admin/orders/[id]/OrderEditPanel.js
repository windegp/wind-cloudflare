// ============================================
// ✏️ ORDER EDIT PANEL — وضع تعديل الطلب + شاشة المراجعة
// ============================================
//
// يعيش داخل صفحة تفاصيل الطلب. كل الحسابات هنا للمعاينة فقط؛
// السيرفر يعيد حساب كل شيء عند الحفظ ولا يثق بأي رقم من هنا.
//
// القواعد (من wind-order-edit-decisions.md — كلها (أ)):
//   - سطور العرض (هدايا/مجانية) مقفولة وتظهر للعرض فقط.
//   - تبديل اللون/المقاس = حذف سطر + إضافة سطر جديد (عبر المنتقي).
//   - الشحن مجمّد؛ العروض مجمّدة؛ المدفوع أونلاين لا يتغيّر إجماليه.
//   - التجاوز اليدوي للإجمالي: مالك/أدمن فقط، سبب إجباري، سقف 200 ج.م.
//   - شاشة مراجعة إجبارية قبل الحفظ.

"use client";

import React, { useMemo, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import {
  SETTLEMENT_LABEL_AR,
  computeEditTotals,
  diffLines,
  isOfferBenefitLine,
  lineNet,
  round2,
  settlementType,
  toAmount,
  validateManualOverride,
} from "@/lib/orderEdit";
import ProductPicker from "./ProductPicker";

const money = (value) => `${toAmount(value).toLocaleString("en-EG")} EGP`;

const ERROR_AR = {
  order_not_editable_status: "الطلب ده مش في حالة تسمح بالتعديل (لازم يكون لم يتم التجهيز).",
  order_not_editable_source: "الطلبات المستوردة من Shopify مش بتتعدل في البداية.",
  order_already_with_shipper: "الطلب ده اتبعت لشركة الشحن — التعديل مقفول.",
  order_has_bundle: "الطلب ده فيه Bundle — مش بيتعدل.",
  online_order_total_locked: "طلب مدفوع أونلاين — الإجمالي لازم يفضل زي ما هو.",
  manual_override_forbidden: "التجاوز اليدوي للإجمالي للمالك والأدمن بس.",
  manual_override_reason_required: "اكتب سبب التجاوز اليدوي.",
  manual_override_cap_exceeded: "التجاوز اليدوي بحد أقصى 200 جنيه.",
  manual_override_increase_forbidden: "التجاوز اليدوي خصم بس — مش زيادة.",
  manual_override_invalid: "الإجمالي اليدوي غير صالح.",
  offer_benefit_lines_locked: "سطور العرض مش بتتعدل.",
  order_must_keep_lines: "لازم يفضل سطر واحد على الأقل في الطلب.",
  product_not_found: "أحد المنتجات مش موجود. حدّث الصفحة وحاول تاني.",
  variant_not_found: "اللون أو المقاس المختار مش موجود للمنتج ده.",
  variant_not_purchasable: "اللون/المقاس المختار غير متوفر حاليًا.",
  variant_insufficient_stock: "الكمية المطلوبة أكبر من المتوفر.",
  order_write_conflict: "الطلب اتعدّل من حد تاني — حدّث الصفحة وحاول تاني.",
  order_not_found: "الطلب مش موجود.",
  invalid_edit_payload: "بيانات التعديل غير صالحة — راجع السطور والخصومات.",
  order_edit_failed: "تعذّر حفظ التعديل — حاول مرة أخرى.",
  product_price_invalid: "سعر أحد المنتجات غير صالح.",
};

function newUid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `line-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function effectivePrice(line) {
  const net = lineNet(line.unitPrice, line.quantity, line.lineDiscount);
  return net ? net.effectiveUnitPrice : toAmount(line.unitPrice);
}

export default function OrderEditPanel({ order, version, profile, onSaved, onCancel }) {
  const originalLines = Array.isArray(order.lineItems) ? order.lineItems : [];
  const offerLines = useMemo(
    () => originalLines.filter(isOfferBenefitLine),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const paidOriginal = useMemo(
    () => originalLines.filter((l) => !isOfferBenefitLine(l)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [lines, setLines] = useState(() =>
    paidOriginal.map((l) => ({
      uid: newUid(),
      productId: String(l.productId || ""),
      productHandle: String(l.productHandle || l.handle || ""),
      productTitle: String(l.productTitle || l.title || l.name || "منتج"),
      image: String(l.image || ""),
      selectedColor: String(l.selectedColor || ""),
      selectedSize: String(l.selectedSize || ""),
      // سعر الوحدة قبل خصم السطر: originalPrice إن وُجد (سطور الخصم وقت
      // الطلب)، وإلا السعر المخزَّن. وخصم السطر يُعاد بناؤه من unitDiscount
      // فقط عندما يكون originalPrice موجودًا — وإلا فالسعر المخزَّن هو
      // الفعلي أصلًا ولا يُخصم مرتين.
      unitPrice: toAmount(
        l.originalPrice != null && toAmount(l.originalPrice) > 0
          ? l.originalPrice
          : l.price,
      ),
      quantity: Number(l.quantity ?? l.qty) || 1,
      lineDiscount:
        l.originalPrice != null &&
        toAmount(l.originalPrice) > 0 &&
        toAmount(l.unitDiscount) > 0
          ? {
              type: "fixed",
              value: toAmount(l.unitDiscount),
            }
          : null,
    })),
  );
  const [orderDiscount, setOrderDiscount] = useState(null);
  const [manualTotal, setManualTotal] = useState("");
  const [manualTotalReason, setManualTotalReason] = useState("");
  const [reason, setReason] = useState("");
  const [picker, setPicker] = useState(null); // { mode: "add" } | { mode: "replace", uid }
  const [showReview, setShowReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const isOwnerOrAdmin = profile?.role === "owner" || profile?.role === "admin";
  const isOnline = String(order["Payment Method"] || "").trim().toLowerCase() !== "cod";
  const oldTotal = round2(toAmount(order.Total));

  const preview = useMemo(
    () =>
      computeEditTotals({
        lines: lines.map((l) => ({
          unitPrice: l.unitPrice,
          quantity: l.quantity,
          discount: l.lineDiscount,
        })),
        offerLines,
        shipping: toAmount(order.Shipping),
        originalDiscountAmount: toAmount(order["Discount Amount"]),
        orderDiscount,
      }),
    [lines, offerLines, order, orderDiscount],
  );

  const manualError = useMemo(
    () =>
      validateManualOverride({
        manualTotal: manualTotal === "" ? null : manualTotal,
        computedTotal: preview?.total,
        reason: manualTotalReason,
        role: profile?.role,
      }),
    [manualTotal, manualTotalReason, preview, profile],
  );

  const finalTotal =
    manualTotal !== "" && preview ? round2(toAmount(manualTotal)) : preview?.total;
  const onlineBlocked = isOnline && preview && round2(finalTotal) !== oldTotal;
  const canReview =
    lines.length > 0 &&
    preview !== null &&
    !manualError &&
    !onlineBlocked;

  const updateLine = (uid, patch) =>
    setLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));

  const removeLine = (uid) => {
    const line = lines.find((l) => l.uid === uid);
    if (!line) return;
    if (lines.length <= 1) {
      setError("لازم يفضل سطر واحد على الأقل في الطلب.");
      return;
    }
    if (!window.confirm(`حذف "${line.productTitle}" من الطلب؟`)) return;
    setLines((prev) => prev.filter((l) => l.uid !== uid));
    setError("");
  };

  const handlePickerSelect = (picked) => {
    if (picker?.mode === "replace") {
      updateLine(picker.uid, {
        productId: picked.productId,
        productHandle: picked.productHandle,
        productTitle: picked.productTitle,
        image: picked.image,
        selectedColor: picked.selectedColor,
        selectedSize: picked.selectedSize,
        unitPrice: picked.price,
        quantity: picked.quantity,
        lineDiscount: null,
      });
    } else {
      setLines((prev) => [
        ...prev,
        {
          uid: newUid(),
          productId: picked.productId,
          productHandle: picked.productHandle,
          productTitle: picked.productTitle,
          image: picked.image,
          selectedColor: picked.selectedColor,
          selectedSize: picked.selectedSize,
          unitPrice: picked.price,
          quantity: picked.quantity,
          lineDiscount: null,
        },
      ]);
    }
    setPicker(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = {
        baseVersion: version,
        lines: lines.map((l) => ({
          productId: l.productId,
          productHandle: l.productHandle,
          selectedColor: l.selectedColor,
          selectedSize: l.selectedSize,
          quantity: l.quantity,
          lineDiscount: l.lineDiscount,
        })),
        orderDiscount,
        reason: reason.trim(),
      };
      if (manualTotal !== "") {
        payload.manualTotal = toAmount(manualTotal);
        payload.manualTotalReason = manualTotalReason.trim();
      }
      const res = await adminFetch(
        `/api/admin/orders/${encodeURIComponent(order.id)}/edit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setError(ERROR_AR[body?.error] || body?.error || "تعذّر حفظ التعديل.");
        setShowReview(false);
        return;
      }
      onSaved(body.order);
    } catch (e) {
      console.error("Order edit save failed:", e);
      setError("تعذّر حفظ التعديل — تحقق من الاتصال وحاول مرة أخرى.");
      setShowReview(false);
    } finally {
      setSaving(false);
    }
  };

  const reviewDiff = useMemo(() => {
    if (!showReview) return null;
    const oldForDiff = paidOriginal.map((l) => ({
      ...l,
      price: toAmount(l.price),
    }));
    const newForDiff = lines.map((l) => ({
      productId: l.productId,
      productHandle: l.productHandle,
      productTitle: l.productTitle,
      name: l.productTitle,
      selectedColor: l.selectedColor,
      selectedSize: l.selectedSize,
      quantity: l.quantity,
      price: effectivePrice(l),
    }));
    return diffLines(oldForDiff, newForDiff);
  }, [showReview, lines, paidOriginal]);

  const settlement = preview
    ? settlementType(order["Payment Method"], oldTotal, finalTotal)
    : null;

  return (
    <div className="space-y-5">
      {isOnline && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm font-bold text-amber-800">
          طلب مدفوع أونلاين — التعديل مسموح فقط إذا لم يتغيّر الإجمالي. أي تغيير
          في الإجمالي سيُرفض عند الحفظ.
        </div>
      )}

      {/* السطور المدفوعة */}
      <div className="space-y-3">
        {lines.map((line) => {
          const eff = effectivePrice(line);
          return (
            <div
              key={line.uid}
              className="border border-gray-200 rounded-xl p-3 sm:p-4 bg-white"
            >
              <div className="flex items-start gap-3">
                <span className="w-14 h-14 bg-gray-50 rounded-lg border border-gray-200 overflow-hidden shrink-0 flex items-center justify-center">
                  {line.image ? (
                    <img src={line.image} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-gray-300 text-xs">لا صورة</span>
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-gray-900 leading-relaxed">
                    {line.productTitle}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    {[line.selectedColor ? `اللون: ${line.selectedColor}` : "",
                      line.selectedSize ? `المقاس: ${line.selectedSize}` : ""]
                      .filter(Boolean)
                      .join(" · ") || "بدون لون/مقاس"}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    سعر الوحدة: {money(line.unitPrice)}
                    {line.lineDiscount && eff < line.unitPrice && (
                      <span className="text-emerald-700 font-bold">
                        {" "}← {money(eff)} بعد الخصم
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => removeLine(line.uid)}
                  className="text-xs font-bold text-red-600 hover:underline shrink-0"
                >
                  حذف
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 mt-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-gray-600">الكمية</span>
                  <button
                    type="button"
                    onClick={() => updateLine(line.uid, { quantity: Math.max(1, line.quantity - 1) })}
                    className="w-8 h-8 border border-gray-300 rounded-lg font-black text-gray-700 hover:bg-gray-50"
                  >
                    −
                  </button>
                  <span className="w-8 text-center text-sm font-black">{line.quantity}</span>
                  <button
                    type="button"
                    onClick={() => updateLine(line.uid, { quantity: Math.min(100, line.quantity + 1) })}
                    className="w-8 h-8 border border-gray-300 rounded-lg font-black text-gray-700 hover:bg-gray-50"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setPicker({ mode: "replace", uid: line.uid })}
                  className="text-xs font-bold text-blue-700 hover:underline"
                >
                  تغيير اللون / المقاس
                </button>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-gray-600">خصم القطعة</span>
                  <select
                    value={line.lineDiscount?.type || ""}
                    onChange={(e) => {
                      const type = e.target.value;
                      updateLine(line.uid, {
                        lineDiscount: type ? { type, value: type === "percent" ? 10 : 0 } : null,
                      });
                    }}
                    className="px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                  >
                    <option value="">بدون خصم</option>
                    <option value="percent">نسبة %</option>
                    <option value="fixed">مبلغ ثابت / وحدة</option>
                  </select>
                  {line.lineDiscount && (
                    <input
                      type="number"
                      min={0}
                      max={line.lineDiscount.type === "percent" ? 100 : line.unitPrice}
                      value={line.lineDiscount.value}
                      onChange={(e) =>
                        updateLine(line.uid, {
                          lineDiscount: {
                            ...line.lineDiscount,
                            value: e.target.value === "" ? "" : Number(e.target.value),
                          },
                        })
                      }
                      className="w-20 px-2 py-1.5 border border-gray-300 rounded-lg text-xs"
                    />
                  )}
                </div>

                <span className="text-xs font-black text-gray-900 mr-auto">
                  {money(eff * line.quantity)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setPicker({ mode: "add" })}
        className="w-full px-4 py-3 border-2 border-dashed border-gray-300 rounded-xl text-sm font-bold text-gray-600 hover:border-[#008060] hover:text-[#008060]"
      >
        + إضافة منتج
      </button>

      {/* سطور العرض المقفولة */}
      {offerLines.length > 0 && (
        <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
          <p className="text-xs font-black text-gray-700 mb-2">
            قطع العرض (مقفولة — تظهر للعرض فقط ولا تُعدَّل)
          </p>
          {offerLines.map((l, i) => (
            <p key={i} className="text-xs text-gray-600 leading-relaxed">
              {l.productTitle || l.name || "منتج"} — الكمية: {Number(l.quantity ?? l.qty) || 1} —{" "}
              {money(l.price)}
              {l.isFree === true ? " (هدية مجانية)" : ""}
            </p>
          ))}
        </div>
      )}

      {/* خصم الطلب */}
      <div className="border border-gray-200 rounded-xl p-4 bg-white space-y-3">
        <p className="text-sm font-black text-gray-900">خصم على الطلب كله (خصم واحد)</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={orderDiscount?.type || ""}
            onChange={(e) => {
              const type = e.target.value;
              setOrderDiscount(type ? { type, value: type === "percent" ? 10 : 0 } : null);
            }}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
          >
            <option value="">بدون خصم</option>
            <option value="percent">نسبة % من الإجمالي</option>
            <option value="fixed">مبلغ ثابت</option>
          </select>
          {orderDiscount && (
            <input
              type="number"
              min={0}
              max={orderDiscount.type === "percent" ? 100 : undefined}
              value={orderDiscount.value}
              onChange={(e) =>
                setOrderDiscount({
                  ...orderDiscount,
                  value: e.target.value === "" ? "" : Number(e.target.value),
                })
              }
              className="w-28 px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          )}
          {preview && orderDiscount && (
            <span className="text-xs font-bold text-emerald-700">
              خصم الطلب: − {money(preview.orderDiscountAmount)}
            </span>
          )}
        </div>
      </div>

      {/* التجاوز اليدوي — مالك/أدمن فقط */}
      {isOwnerOrAdmin && (
        <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-3">
          <p className="text-sm font-black text-gray-900">
            تجاوز يدوي للإجمالي (خصم شفوي — اختياري)
          </p>
          <p className="text-xs text-gray-600">
            الإجمالي المحسوب: {preview ? money(preview.total) : "—"} — التجاوز خصم
            فقط وبحد أقصى 200 جنيه، ويُسجَّل كخصم يدوي بسبب مكتوب.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="number"
              min={0}
              value={manualTotal}
              onChange={(e) => setManualTotal(e.target.value)}
              placeholder="الإجمالي النهائي (جنيه)"
              className="flex-1 min-w-[180px] px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
            />
            <input
              type="text"
              value={manualTotalReason}
              onChange={(e) => setManualTotalReason(e.target.value)}
              placeholder="سبب التجاوز (إجباري مع التجاوز)"
              className="flex-[2] min-w-[220px] px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
            />
          </div>
          {manualError && (
            <p className="text-xs font-bold text-red-600">
              {ERROR_AR[manualError] || manualError}
            </p>
          )}
        </div>
      )}

      {/* سبب التعديل */}
      <div>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="سبب التعديل (اختياري — يظهر في سجل الطلب)"
          className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
        />
      </div>

      {/* ملخص المعاينة */}
      <div className="border border-gray-200 rounded-xl p-4 bg-white space-y-2">
        <div className="flex justify-between text-sm">
          <span className="text-gray-500">الإجمالي قبل التعديل</span>
          <span className="font-bold text-gray-800">{money(oldTotal)}</span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="text-gray-500">الإجمالي بعد التعديل</span>
          <span className="font-black text-gray-900">
            {preview ? money(finalTotal) : "—"}
          </span>
        </div>
        {preview && (
          <div className="flex justify-between text-sm">
            <span className="text-gray-500">الفرق</span>
            <span className={`font-bold ${finalTotal > oldTotal ? "text-blue-700" : finalTotal < oldTotal ? "text-emerald-700" : "text-gray-700"}`}>
              {finalTotal > oldTotal ? "+" : ""}{money(finalTotal - oldTotal)}
            </span>
          </div>
        )}
        {preview === null && (
          <p className="text-xs font-bold text-red-600">
            راجع الخصومات — قيمة غير صالحة (نسبة أكبر من 100% أو مبلغ أكبر من السعر).
          </p>
        )}
        {onlineBlocked && (
          <p className="text-xs font-bold text-red-600">
            طلب مدفوع أونلاين — الإجمالي الجديد يختلف عن القديم، والحفظ مرفوض.
          </p>
        )}
        {preview && settlement && (
          <p className="text-xs font-bold text-gray-600 pt-1 border-t border-gray-100">
            التسوية: {SETTLEMENT_LABEL_AR[settlement]}
          </p>
        )}
      </div>

      {error && (
        <p className="text-sm font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="flex-1 px-4 py-3 border border-gray-300 rounded-lg text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          إلغاء التعديل
        </button>
        <button
          type="button"
          onClick={() => setShowReview(true)}
          disabled={!canReview || saving}
          className="flex-1 px-4 py-3 bg-[#008060] text-white rounded-lg text-sm font-bold hover:bg-[#006e52] disabled:bg-gray-300 disabled:cursor-not-allowed"
        >
          مراجعة وحفظ
        </button>
      </div>

      {picker && (
        <ProductPicker
          initial={
            picker.mode === "replace"
              ? lines.find((l) => l.uid === picker.uid)
              : null
          }
          onSelect={handlePickerSelect}
          onClose={() => setPicker(null)}
        />
      )}

      {/* شاشة المراجعة */}
      {showReview && reviewDiff && preview && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" dir="rtl">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg my-6">
            <div className="px-5 py-4 border-b border-gray-100">
              <h3 className="font-black text-base text-gray-900">مراجعة التعديل قبل الحفظ</h3>
              <p className="text-xs text-gray-500 mt-1">
                راجع التغييرات جيدًا — الحفظ نهائي ويُسجَّل في سجل الطلب.
              </p>
            </div>
            <div className="p-5 space-y-4">
              {reviewDiff.added.length > 0 && (
                <div>
                  <p className="text-xs font-black text-emerald-700 mb-1">أُضيف:</p>
                  {reviewDiff.added.map((l, i) => (
                    <p key={i} className="text-sm text-gray-700">
                      + {l.title} — {l.color} {l.size} × {l.quantity} — {money(l.price * l.quantity)}
                    </p>
                  ))}
                </div>
              )}
              {reviewDiff.removed.length > 0 && (
                <div>
                  <p className="text-xs font-black text-red-600 mb-1">حُذف:</p>
                  {reviewDiff.removed.map((l, i) => (
                    <p key={i} className="text-sm text-gray-700">
                      − {l.title} — {l.color} {l.size} × {l.quantity} — {money(l.price * l.quantity)}
                    </p>
                  ))}
                </div>
              )}
              {reviewDiff.changed.length > 0 && (
                <div>
                  <p className="text-xs font-black text-blue-700 mb-1">تغيّرت الكمية:</p>
                  {reviewDiff.changed.map((l, i) => (
                    <p key={i} className="text-sm text-gray-700">
                      {l.title} — {l.color} {l.size}: {l.oldQuantity} ← {l.newQuantity}
                    </p>
                  ))}
                </div>
              )}
              {reviewDiff.added.length === 0 &&
                reviewDiff.removed.length === 0 &&
                reviewDiff.changed.length === 0 && (
                  <p className="text-sm text-gray-500">
                    لا تغيير في السطور — التعديل في الخصومات أو الإجمالي فقط.
                  </p>
                )}

              <div className="border-t border-gray-100 pt-3 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الإجمالي القديم</span>
                  <span className="font-bold">{money(oldTotal)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الإجمالي الجديد</span>
                  <span className="font-black text-base">{money(finalTotal)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الفرق</span>
                  <span className="font-bold">
                    {finalTotal > oldTotal ? "+" : ""}{money(finalTotal - oldTotal)}
                  </span>
                </div>
                <p className="text-xs font-bold text-gray-600">
                  التسوية: {SETTLEMENT_LABEL_AR[settlement]}
                </p>
                {manualTotal !== "" && (
                  <p className="text-xs font-bold text-amber-700">
                    تجاوز يدوي: خصم {money(preview.total - finalTotal)} — السبب:{" "}
                    {manualTotalReason}
                  </p>
                )}
                {reason.trim() && (
                  <p className="text-xs text-gray-600">السبب: {reason.trim()}</p>
                )}
              </div>

              {error && (
                <p className="text-sm font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}
            </div>
            <div className="flex gap-2 px-5 py-4 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowReview(false)}
                disabled={saving}
                className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                رجوع للتعديل
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="flex-1 px-4 py-2.5 bg-[#008060] text-white rounded-lg text-sm font-bold hover:bg-[#006e52] disabled:opacity-50"
              >
                {saving ? "جارٍ الحفظ…" : "حفظ التعديل"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
