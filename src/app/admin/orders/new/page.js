"use client";

// ============================================
// 🧾 ADMIN NEW ORDER — إنشاء طلب يدوي لعملاء الرسائل
// ============================================
//
// الصفحة بتجمع بيانات العميل والمنتجات وبتبعتهم للسيرفر، والسيرفر
// بيسعّر الطلب بمحرك الموقع (عروض + كود + خصم أول طلب + شحن المحافظة)،
// بيحفظه بنفس مسار التشيك آوت، وبيبعت الإيميل والإشعار فورًا.
//
// مفيش سعر بيتحسب هنا: أسعار السطور اللي بتظهر تقديرية من الكتالوج،
// والإجمالي النهائي هو اللي بيرجع من السيرفر بعد الحفظ.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import ProductPicker from "@/app/admin/orders/[id]/ProductPicker";
import ManualOrderForm from "./ManualOrderForm";

function newRequestId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // fall through
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const EMPTY_CUSTOMER = {
  email: "",
  phone: "",
  firstName: "",
  lastName: "",
  address: "",
  landmark: "",
  city: "",
  governorate: "",
  postalCode: "",
  altPhone: "",
};

export default function NewManualOrderPage() {
  const [customer, setCustomer] = useState(EMPTY_CUSTOMER);
  const [lines, setLines] = useState([]);
  const [promoCode, setPromoCode] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cod");
  // 🧪 طلب تجريبي: بيتخطى Meta وعدّاد العميل، وبيظهر بشارة في قائمة الطلبات.
  const [isTest, setIsTest] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [requestId, setRequestId] = useState("");
  // بصمة البيانات وقت آخر إنشاء ناجح (بدون مفتاح المحاولة).
  const createdSnapshotRef = useRef(null);

  // مفتاح المحاولة: بيمنع تكرار الطلب لو الزر اتضغط مرتين. بيتجدد بعد
  // إنشاء ناجح أو لو البيانات اتغيرت بعد محاولة سابقة.
  useEffect(() => {
    setRequestId(newRequestId());
  }, []);

  const onChange = useCallback((field, value) => {
    setCustomer((prev) => ({ ...prev, [field]: value }));
    setError("");
  }, []);

  const addLine = useCallback((line) => {
    setPickerOpen(false);
    if (!line) return;
    setLines((prev) => [
      ...prev,
      {
        productId: line.productId || "",
        productHandle: line.productHandle || line.handle || "",
        title: line.productTitle || line.title || "",
        price: Number(line.price) || 0,
        image: line.image || "",
        selectedColor: line.selectedColor || "",
        selectedSize: line.selectedSize || "",
        quantity: Number(line.quantity) || 1,
      },
    ]);
    setError("");
  }, []);

  const changeLineQty = useCallback((index, value) => {
    const quantity = Math.max(1, Math.min(20, Number(value) || 1));
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, quantity } : line)));
  }, []);

  const removeLine = useCallback((index) => {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const payload = useMemo(
    () => ({
      requestId,
      paymentMethod,
      isTest,
      customer,
      promoCode,
      lines: lines.map((line) => ({
        productId: line.productId,
        productHandle: line.productHandle,
        selectedColor: line.selectedColor,
        selectedSize: line.selectedSize,
        quantity: line.quantity,
        image: line.image,
      })),
    }),
    [requestId, paymentMethod, isTest, customer, promoCode, lines],
  );

  const create = useCallback(async () => {
    if (submitting || result) return;
    setSubmitting(true);
    setError("");
    setResult(null);
    try {
      const response = await adminFetch("/api/admin/orders/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success) {
        if (data?.error === "CHECKOUT_ID_REUSED") {
          // نفس المحاولة بقت ببيانات مختلفة: مفتاح جديد ومحاولة تانية.
          setRequestId(newRequestId());
          setError("البيانات اتغيرت بعد أول محاولة. راجع الطلب واضغط «إنشاء الطلب» تاني.");
          return;
        }
        setError(data?.message || data?.error || "تعذر إنشاء الطلب. حاول تاني.");
        return;
      }
      setResult(data);
      // بصمة البيانات اللي اتعمل بيها الطلب: أي تعديل بعدها يفتح محاولة
      // جديدة بدل ما الزر يفضل مقفول على طول.
      createdSnapshotRef.current = JSON.stringify({ ...payload, requestId: "" });
      setRequestId(newRequestId());
    } catch {
      setError("تعذر الاتصال بالسيرفر. الطلب لم يُنشأ — حاول تاني.");
    } finally {
      setSubmitting(false);
    }
  }, [payload, submitting, result]);

  // تعديل البيانات بعد إنشاء ناجح = طلب جديد: بنشيل نتيجة النجاح ونولّد
  // مفتاح محاولة جديد، فالطلب اللي اتعمل مايتكررش ومايتعدلش بالغلط.
  useEffect(() => {
    if (!result || !createdSnapshotRef.current) return;
    if (JSON.stringify({ ...payload, requestId: "" }) === createdSnapshotRef.current) return;
    createdSnapshotRef.current = null;
    setResult(null);
    setRequestId(newRequestId());
  }, [payload, result]);

  return (
    <>
      <ManualOrderForm
        values={customer}
        onChange={onChange}
        lines={lines}
        onPickProduct={() => setPickerOpen(true)}
        onChangeLineQty={changeLineQty}
        onRemoveLine={removeLine}
        promoCode={promoCode}
        onPromoChange={setPromoCode}
        paymentMethod={paymentMethod}
        onPaymentMethodChange={setPaymentMethod}
        isTest={isTest}
        onIsTestChange={setIsTest}
        submitting={submitting}
        error={error}
        result={result}
        onCreate={create}
      />
      {pickerOpen ? (
        <ProductPicker
          initial={null}
          onSelect={addLine}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
    </>
  );
}
