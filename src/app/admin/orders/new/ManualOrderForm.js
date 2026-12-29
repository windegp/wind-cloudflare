"use client";

// ============================================
// 🧾 MANUAL ORDER FORM — فورم إنشاء طلب يدوي
// ============================================
//
// عرض بس: كل الحالة في الصفحة (src/app/admin/orders/new/page.js).
// مفيش أي سعر بيتحسب هنا — السعر النهائي بيرجع من السيرفر بعد الإنشاء.

import React from "react";
import AreaSuggestions, { AreaConfirmButton } from "@/components/checkout/AreaSuggestions";
import { useCityGovernoratePicker } from "@/components/checkout/useCityGovernoratePicker";
import { manualOrderButtonState, manualOrderWarnings } from "@/lib/manualOrderFeedback";

const FIELD_CLASS =
  "w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-800 outline-none transition focus:border-gray-400 placeholder:text-gray-400";
const LABEL_CLASS = "mb-1.5 block text-[12px] font-semibold text-gray-500";

function Field({ label, children }) {
  return (
    <label className="block">
      <span className={LABEL_CLASS}>{label}</span>
      {children}
    </label>
  );
}

const money = (value) => `${Number(value || 0).toLocaleString("en-EG")} ج.م`;

export default function ManualOrderForm({
  values = {},
  onChange = () => {},
  lines = [],
  onPickProduct = () => {},
  onChangeLineQty = () => {},
  onRemoveLine = () => {},
  promoCode = "",
  onPromoChange = () => {},
  paymentMethod = "cod",
  onPaymentMethodChange = () => {},
  isTest = false,
  onIsTestChange = () => {},
  submitting = false,
  error = "",
  result = null,
  onCreate = () => {},
}) {
  const estimatedTotal = lines.reduce(
    (sum, line) => sum + Number(line.price || 0) * Number(line.quantity || 0),
    0,
  );
  // بعد إنشاء ناجح بنقفل الزر لحد ما البيانات تتغير، عشان مايتعملش طلب
  // تاني بالغلط بنفس العميل ونفس السطور.
  const button = manualOrderButtonState({ submitting, result });
  const warnings = manualOrderWarnings(result);

  // اقتراحات المنطقة من كل المحافظات: الموظف بيكتب اسم المنطقة، والاختيار
  // بيكتب الاسم ويحدد المحافظة أوتوماتيك (سموحة -> الإسكندرية). المحافظة
  // تفضل حقل نصي عادي يتعدل. مفيش أي ids بتتخزن ومفيش تغيير في الحفظ
  // أو التسعير.
  // نفس قواعد الشيك آوت (مكوّن مشترك): الاختيار بيكتب المنطقة ويحدد
  // المحافظة، وتغيير المحافظة بعد الاختيار بيمسح المنطقة مع نفس التنبيه.
  // المسار العام احتياطي لو مسار الأدمن رفض، والفشل ما بيمنعش الحفظ.
  const areaSearch = useCityGovernoratePicker({
    city: values.city || "",
    governorate: values.governorate || "",
    fallbackEndpoint: "/api/bosta/area-search",
    onCityChange: (value) => onChange("city", value),
    onGovernorateChange: (value) => onChange("governorate", value),
  });

  return (
    <div dir="rtl" className="mx-auto max-w-[860px] px-5 py-8">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-gray-900">طلب جديد</h1>
          <p className="mt-1 text-xs text-gray-500">
            للعملاء اللي بيطلبوا من الرسائل. الطلب بيتحسب على السيرفر بنفس عروض وخصومات الموقع.
          </p>
        </div>
        <a
          href="/admin/orders"
          className="shrink-0 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50"
        >
          رجوع للطلبات
        </a>
      </div>

      <div className="space-y-4">
        {/* بيانات العميل */}
        <section className="rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-bold text-gray-800">بيانات العميل</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="الإيميل (إجباري — عليه بيتبعت تأكيد الطلب)">
              <input
                className={FIELD_CLASS}
                type="email"
                name="email"
                value={values.email || ""}
                onChange={(event) => onChange("email", event.target.value)}
                placeholder="customer@example.com"
              />
            </Field>
            <Field label="رقم التليفون">
              <input
                className={FIELD_CLASS}
                type="tel"
                name="phone"
                value={values.phone || ""}
                onChange={(event) => onChange("phone", event.target.value)}
                placeholder="01xxxxxxxxx"
              />
            </Field>
            <Field label="الاسم الأول">
              <input
                className={FIELD_CLASS}
                name="firstName"
                value={values.firstName || ""}
                onChange={(event) => onChange("firstName", event.target.value)}
              />
            </Field>
            <Field label="اسم العائلة">
              <input
                className={FIELD_CLASS}
                name="lastName"
                value={values.lastName || ""}
                onChange={(event) => onChange("lastName", event.target.value)}
              />
            </Field>
            <Field label="العنوان بالتفصيل">
              <input
                className={FIELD_CLASS}
                name="address"
                value={values.address || ""}
                onChange={(event) => onChange("address", event.target.value)}
              />
            </Field>
            <Field label="علامة مميزة (اختياري)">
              <input
                className={FIELD_CLASS}
                name="landmark"
                value={values.landmark || ""}
                onChange={(event) => onChange("landmark", event.target.value)}
              />
            </Field>
            {/* الـref لازم يشمل الحقل والقايمة مع بعض، وإلا أي لمسة على اقتراح
                بتتحسب "برّه" فالقايمة بتتقفل قبل ما الاختيار يوصل. */}
            <div className="relative" ref={areaSearch.containerRef}>
              <Field label="المدينة / المنطقة">
                <div className="relative">
                  <input
                    className={`${FIELD_CLASS} pl-12${areaSearch.panelProps.open ? " !border-gray-300 !border-b-gray-100 !rounded-b-none ring-2 ring-blue-600" : ""}`}
                    name="city"
                    placeholder="اكتب المنطقة أو اختار من القايمة"
                    autoComplete="off"
                    value={values.city || ""}
                    onChange={(event) => onChange("city", event.target.value)}
                    {...areaSearch.inputProps}
                  />
                  <AreaConfirmButton {...areaSearch.confirmProps} />
                </div>
              </Field>
              {/* اللوحة برة الـlabel: لو جوه، ضغطة على اقتراح بترجع تفوّس الحقل
                  وتفتح القايمة تاني بعد الاختيار. */}
              <AreaSuggestions {...areaSearch.panelProps} />
              {areaSearch.note ? (
                <p role="status" className="mt-1 text-[12px] font-medium text-amber-700">{areaSearch.note}</p>
              ) : null}
            </div>
            <Field label="المحافظة">
              <input
                className={FIELD_CLASS}
                name="governorate"
                value={values.governorate || ""}
                onChange={(event) => areaSearch.changeGovernorate(event.target.value)}
                placeholder="القاهرة"
              />
            </Field>
          </div>
        </section>

        {/* المنتجات */}
        <section className="rounded-2xl border border-gray-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-800">المنتجات</h2>
            <button
              type="button"
              onClick={onPickProduct}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
            >
              + ضيف منتج
            </button>
          </div>

          {lines.length === 0 ? (
            <p className="rounded-xl bg-gray-50 px-4 py-6 text-center text-xs text-gray-400">
              مفيش منتجات لسه. اضغط «ضيف منتج» واختار اللون والمقاس.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {lines.map((line, index) => (
                <li key={`${line.productId || line.productHandle}-${index}`} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-gray-800">
                      {line.title || line.productHandle || line.productId}
                    </p>
                    <p className="mt-0.5 text-[12px] text-gray-400">
                      {[line.selectedColor, line.selectedSize].filter(Boolean).join(" / ") || "بدون خيارات"}
                      {line.price ? ` • ${money(line.price)}` : ""}
                    </p>
                  </div>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={line.quantity}
                    onChange={(event) => onChangeLineQty(index, event.target.value)}
                    className="w-16 rounded-lg border border-gray-200 px-2 py-1.5 text-center text-sm outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveLine(index)}
                    className="text-xs font-semibold text-red-500 hover:text-red-600"
                  >
                    حذف
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="كود خصم (اختياري)">
              <input
                className={FIELD_CLASS}
                name="promoCode"
                value={promoCode}
                onChange={(event) => onPromoChange(event.target.value.toUpperCase())}
                placeholder="مثال: WELCOME10"
              />
            </Field>
            <Field label="طريقة الدفع">
              <div className="flex gap-2">
                {[
                  { value: "cod", label: "دفع عند الاستلام" },
                  { value: "instapay", label: "InstaPay" },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => onPaymentMethodChange(option.value)}
                    className={`flex-1 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                      paymentMethod === option.value
                        ? "border-gray-900 bg-gray-900 text-white"
                        : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </Field>
            <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(isTest)}
                  onChange={(e) => onIsTestChange(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-amber-600 rounded cursor-pointer"
                />
                <span className="text-xs font-semibold text-amber-900">
                  طلب تجريبي
                  <span className="mt-0.5 block text-[12px] font-normal text-amber-800">
                    بيتعلم «تجربة» في قائمة الطلبات، وبيتخطى Meta Purchase وعدّاد العميل. الإيميلات بتوصل عادي.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* الملخص والإنشاء */}
        <section className="rounded-2xl border border-gray-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>إجمالي المنتجات (تقديري من كتالوج المنتجات)</span>
            <span className="font-semibold text-gray-800">{money(estimatedTotal)}</span>
          </div>
          <p className="mt-1 text-[12px] text-gray-400">
            الشحن والعروض وخصم أول طلب وكود الخصم بيتحسبوا على السيرفر وقت الإنشاء، والإجمالي النهائي بيظهر بعد الحفظ.
          </p>

          {error ? (
            <p className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-xs font-semibold text-red-600">
              {error}
            </p>
          ) : null}

          {result ? (
            <div className="mt-3 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
              <p className="font-bold">
                تم إنشاء الطلب {result.orderNumber ? `#${result.orderNumber}` : result.orderId}
              </p>
              <p className="mt-1">
                الإجمالي {money(result.totals?.total)} • شحن {money(result.totals?.shipping)} • خصم {money(result.totals?.discount)}
              </p>
              <a href={`/admin/orders/${result.orderId}`} className="mt-2 inline-block font-semibold text-emerald-700 underline">
                افتح الطلب
              </a>
              {warnings.length ? (
                <ul className="mt-2 space-y-1 border-t border-emerald-100 pt-2 text-[12px] font-semibold text-amber-700">
                  {warnings.map((warning) => (
                    <li key={warning.code}>⚠ {warning.message}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            onClick={onCreate}
            disabled={button.disabled}
            className="mt-4 w-full rounded-xl bg-gray-900 px-4 py-3 text-sm font-bold text-white transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-60"
          >
            {button.label}
          </button>
        </section>
      </div>
    </div>
  );
}
