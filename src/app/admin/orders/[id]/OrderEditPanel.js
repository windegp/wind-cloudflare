// ============================================
// ✏️ ORDER EDIT PANEL — وضع تعديل الطلب + شاشة المراجعة
// ============================================
//
// يعيش داخل صفحة تفاصيل الطلب. لا يُحسب أي رقم هنا: المعاينة تأتي
// من POST .../edit مع preview=true — نفس مسار الحفظ ونفس دالة
// التشيك آوت — فما تراه هو ما سيُحفظ بالضبط. السيرفر لا يثق بأي
// رقم من المتصفح.
//
// القواعد (قرارات المالك):
//   - الطلب المعدَّل يُعاد حسابه كطلب جديد: العروض والشحن الشغّالة
//     وقت التعديل. لا سطور عرض مجمّدة.
//   - كود الخصم الأصلي لا يُعاد تطبيقه تلقائيًا؛ الموظف قد يكتبه
//     يدويًا مع ملاحظة "العميل استخدم كود X في الطلب الأصلي".
//   - المدفوع أونلاين قابل للتعديل؛ فرق الإجمالي تسوية يدوية
//     (رد/تحصيل) بتأكيد إجباري قبل الحفظ.
//   - الهدايا: الموظف يختار؛ اللون الافتراضي لون متاح مختلف عن
//     ألوان القطع المدفوعة (نفس قاعدة السلة).
//   - شاشة مراجعة إجبارية قبل الحفظ + تحذير أن الإجماليات بعروض
//     وإعدادات وقت التعديل.

"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import { getDb } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore/lite";
import { getVariantBehavior } from "@/lib/inventoryHelpers";
import { getOfferGiftSelectionKey } from "@/lib/offerEngine";
import {
  CUSTOMER_GOVERNORATES,
  SETTLEMENT_LABEL_AR,
  buildEditablePaidLines,
  buildOriginalAutoGiftSelections,
  buildOriginalSelectGiftSelections,
  colorImageFor,
  currentCustomer,
  normalizeText,
  round2,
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
  online_settlement_confirmation_required:
    "طلب مدفوع أونلاين وفيه فرق في الإجمالي — أكّد التسوية اليدوية قبل الحفظ.",
  manual_override_forbidden: "التجاوز اليدوي للإجمالي للمالك والأدمن بس.",
  manual_override_reason_required: "اكتب سبب التجاوز اليدوي.",
  manual_override_cap_exceeded: "التجاوز اليدوي بحد أقصى 200 جنيه.",
  manual_override_increase_forbidden: "التجاوز اليدوي خصم بس — مش زيادة.",
  manual_override_invalid: "الإجمالي اليدوي غير صالح.",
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
  quote_rejected: "إعادة الحساب رفضت السلة الحالية — راجع الرسالة بالأسفل.",
  invalid_customer_name: "اسم العميل مطلوب.",
  invalid_customer_address: "عنوان الشارع مطلوب.",
  invalid_customer_city: "المدينة أو المنطقة مطلوبة.",
  invalid_customer_phone: "رقم الهاتف غير صالح — لازم 11 رقم ويبدأ بـ 01.",
  invalid_customer_email: "البريد الإلكتروني غير صالح.",
  invalid_customer_governorate: "المحافظة لازم تكون من القائمة.",
  invalid_customer_payload: "بيانات العميل غير صالحة.",
  order_edit_customer_only: "الطلب «جاهز للشحن»: بيانات العميل بس هي اللي بتتعدل — السطور والأسعار مش بتتغيّر بعد التجهيز.",
  order_edit_no_customer_changes: "مفيش أي تغيير في بيانات العميل.",
  order_edit_shipping_area_locked: "المحافظة مقفولة بعد التجهيز — تغييرها بيغيّر الشحن ومنطقة التوصيل، فمحتاج إلغاء الشحنة وإعادة الإنشاء.",
  bosta_area_unknown: "منطقة بوسطة المحفوظة على الطلب ناقصة، فمش ممكن تحديث الشحنة. حدّد المنطقة أو أعد إنشاء الشحنة.",
  bosta_not_configured: "مفتاح بوسطة غير مضبوط على السيرفر.",
  bosta_delivery_not_found: "الشحنة مش موجودة عند بوسطة — راجع رقم التتبع أو أعد إنشاء الشحنة.",
  bosta_update_unavailable: "تعذّر الوصول لبوسطة، فمفيش أي تعديل اتحفظ. حاول تاني.",
  bosta_update_failed: "بوسطة رجّعت خطأ، فمفيش أي تعديل اتحفظ. حاول تاني.",
};

function newUid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `line-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

// استخراج كود الخصم الأصلي من ملخص الخصومات المخزَّن (أفضل جهد).
function extractOriginalPromoCode(order) {
  const breakdown = Array.isArray(order["Discount Breakdown"]) ? order["Discount Breakdown"] : [];
  for (const line of breakdown) {
    const label = String(line?.label || "");
    const match = label.match(/(?:كود الخصم|قسيمة شراء)\s+([^\s]+)/);
    if (match) return match[1];
  }
  const label = String(order["Discount Label"] || "");
  const match = label.match(/(?:كود الخصم|قسيمة شراء)\s+([^\s]+)/);
  return match ? match[1] : "";
}

// نفس قاعدة السلة: لون افتراضي متاح مختلف عن ألوان القطع المدفوعة،
// وإلا أول لون متاح، وإلا لا شيء.
function pickDefaultGiftVariant(product, paidColors) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const available = variants.filter((v) => {
    const behavior = getVariantBehavior(v?.inventoryStatus);
    if (!behavior.canPurchase) return false;
    if (["IN_STOCK", "LOW_STOCK"].includes(behavior.status)) {
      const qty = Number(v?.quantity);
      return !Number.isFinite(qty) || qty > 0;
    }
    return true;
  });
  const colorOf = (v) => String(v?.option1Value || v?.option2Value || "");
  const sizeOf = (v) =>
    String(v?.option2Name?.toLowerCase().includes("size") ? v?.option2Value : "" || "");
  const different = available.find((v) => !paidColors.has(normalizeText(colorOf(v))));
  const chosen = different || available[0] || null;
  if (!chosen) return null;
  return { color: colorOf(chosen), size: sizeOf(chosen) };
}

export default function OrderEditPanel({ order, version, profile, onSaved, onCancel, customerOnly = false }) {
  const originalLines = Array.isArray(order.lineItems) ? order.lineItems : [];
  const paidOriginal = useMemo(
    () => buildEditablePaidLines(originalLines),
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
      quantity: Number(l.quantity ?? l.qty) || 1,
      lineDiscount: null,
    })),
  );
  // بيانات العميل: كلها قابلة للتعديل من هنا (الاسم، الهاتف، العنوان،
  // المدينة، المحافظة، الإيميل) — القطع مش جزء منها.
  const [customer, setCustomer] = useState(() => currentCustomer(order));
  const [orderDiscount, setOrderDiscount] = useState(null);
  const [manualTotal, setManualTotal] = useState("");
  const [manualTotalReason, setManualTotalReason] = useState("");
  const [reason, setReason] = useState("");
  const [promoCode, setPromoCode] = useState("");
  // اختيار العميل الأصلي للهدايا يُحفظ كما هو (حتى لو خلص لونه من المخزون —
  // قرار المالك: القطعة قد تكون جهّزت فعلًا). الافتراضي يُملأ فقط لهدية
  // جديدة بلا اختيار أصلي، وتغيير الموظف اليدوي يُحترم دائمًا.
  const [giftSelections, setGiftSelections] = useState(() =>
    buildOriginalSelectGiftSelections(originalLines),
  ); // select-gift: [{selectionId, id, title, image, selectedColor, selectedSize}]
  const [offerGiftSelections, setOfferGiftSelections] = useState(() =>
    buildOriginalAutoGiftSelections(originalLines),
  ); // auto-gift variants
  const [productsById, setProductsById] = useState({}); // بيانات منتجات الهدايا
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [picker, setPicker] = useState(null); // { mode: "add" } | { mode: "replace", uid }
  const [giftPickerOffer, setGiftPickerOffer] = useState(null); // عرض اختيار هدية مفتوح
  const [showReview, setShowReview] = useState(false);
  const [confirmSettlement, setConfirmSettlement] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const previewSeq = useRef(0);

  const isOwnerOrAdmin = profile?.role === "owner" || profile?.role === "admin";
  const isOnline = String(order["Payment Method"] || "").trim().toLowerCase() !== "cod";
  const oldTotal = round2(toAmount(order.Total));
  const originalPromoCode = useMemo(() => extractOriginalPromoCode(order), [order]);

  const buildPayload = (preview) => {
    // «جاهز للشحن»: بيانات العميل بس — السطور والأسعار ما بتتبعتش أصلًا،
    // والسيرفر بيرفض أي محاولة لتعديلها في الحالة دي.
    if (customerOnly) {
      return {
        baseVersion: version,
        preview,
        customer,
        reason: reason.trim(),
        customerOnly: true,
      };
    }
    const payload = {
      baseVersion: version,
      preview,
      lines: lines.map((l) => ({
        productId: l.productId,
        productHandle: l.productHandle,
        selectedColor: l.selectedColor,
        selectedSize: l.selectedSize,
        quantity: l.quantity,
        lineDiscount: l.lineDiscount,
        image: String(l.image || ""),
      })),
      customer,
      orderDiscount,
      promoCode: promoCode.trim(),
      reason: reason.trim(),
    };
    if (Object.keys(offerGiftSelections).length > 0) {
      payload.offerGiftSelections = offerGiftSelections;
    }
    if (giftSelections.length > 0) {
      payload.customerChoiceGiftSelections = giftSelections.map((g) => ({
        selectionId: g.selectionId,
        id: g.id,
        productHandle: String(g.productHandle || ""),
        selectedColor: g.selectedColor,
        selectedSize: g.selectedSize,
        image: String(g.image || ""),
      }));
    }
    if (manualTotal !== "") {
      payload.manualTotal = toAmount(manualTotal);
      payload.manualTotalReason = manualTotalReason.trim();
    }
    return payload;
  };

  // ——— المعاينة الحية من السيرفر (نفس مسار الحفظ) ———
  useEffect(() => {
    if (customerOnly) {
      setPreviewData(null);
      return;
    }
    if (lines.length < 1) {
      setPreviewData(null);
      return;
    }
    const seq = ++previewSeq.current;
    setPreviewLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await adminFetch(
          `/api/admin/orders/${encodeURIComponent(order.id)}/edit`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildPayload(true)),
          },
        );
        const body = await res.json().catch(() => ({}));
        if (seq !== previewSeq.current) return;
        if (!res.ok || !body?.success) {
          setPreviewData(null);
          setError(
            body?.message || ERROR_AR[body?.error] || body?.error || "تعذّرت المعاينة.",
          );
        } else {
          setPreviewData(body.preview);
          setError("");
        }
      } catch {
        if (seq === previewSeq.current) {
          setPreviewData(null);
          setError("تعذّرت المعاينة — تحقق من الاتصال.");
        }
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false);
      }
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, customer, orderDiscount, manualTotal, manualTotalReason, promoCode, offerGiftSelections, giftSelections]);

  // ——— جلب بيانات منتجات الهدايا (لمنتقيات اللون) ———
  const giftProductIds = useMemo(() => {
    const ids = new Set();
    for (const line of previewData?.lineItems || []) {
      if (line.isAutoAddedOfferGift && line.productId) ids.add(String(line.productId));
    }
    for (const offer of previewData?.eligibleSelectGiftOffers || []) {
      for (const id of offer.giftProductIds || []) ids.add(String(id));
    }
    return [...ids];
  }, [previewData]);

  useEffect(() => {
    const missing = giftProductIds.filter((pid) => !productsById[pid]);
    if (!missing.length) return;
    let cancelled = false;
    (async () => {
      const db = getDb();
      const found = {};
      for (const pid of missing.slice(0, 20)) {
        try {
          const snap = await getDoc(doc(db, "products", pid));
          if (snap.exists()) found[pid] = { id: snap.id, ...snap.data() };
        } catch {
          // منتج هدية غير مقروء من المتصفح — يُترك بلا منتقي لون.
        }
      }
      if (!cancelled && Object.keys(found).length) {
        setProductsById((prev) => ({ ...prev, ...found }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftProductIds]);

  const paidColors = useMemo(
    () => new Set(lines.map((l) => normalizeText(l.selectedColor)).filter(Boolean)),
    [lines],
  );

  // إصلاح صور السطور المدفوعة: عند فتح التعديل نقرأ منتجات السطور ونعيد حساب
  // صورة اللون الحالي — كده الطلبات اللي اتحفظت بصورة افتراضية غلط تتصحح
  // تلقائيًا عند أول إعادة تعديل وحفظ. منتج غير مقروء → تُترك الصورة كما هي.
  const paidProductIds = useMemo(
    () =>
      [...new Set(lines.map((l) => String(l.productId || l.productHandle || "")).filter(Boolean))],
    [lines],
  );

  useEffect(() => {
    const missing = paidProductIds.filter((pid) => !productsById[pid]);
    if (!missing.length) return;
    let cancelled = false;
    (async () => {
      const db = getDb();
      const found = {};
      for (const pid of missing.slice(0, 20)) {
        try {
          const snap = await getDoc(doc(db, "products", pid));
          if (snap.exists()) found[pid] = { id: snap.id, ...snap.data() };
        } catch {
          // منتج غير مقروء من المتصفح — تُترك صورة السطر كما هي.
        }
      }
      if (!cancelled && Object.keys(found).length) {
        setProductsById((prev) => ({ ...prev, ...found }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paidProductIds]);

  // تطبيق صورة اللون الصحيحة على السطور بعد وصول بيانات المنتجات.
  useEffect(() => {
    setLines((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        const product = productsById[String(l.productId || l.productHandle)] || null;
        if (!product) return l;
        const img = colorImageFor(product, l.selectedColor);
        if (!img || img === l.image) return l;
        changed = true;
        return { ...l, image: img };
      });
      return changed ? next : prev;
    });
  }, [productsById]);

  // اللون الافتراضي للهدية التلقائية: أول لون متاح مختلف عن المدفوع — يُملأ
  // مرة واحدة لكل مفتاح هدية بلا اختيار أصلي، واختيار العميل المهيَّأ من
  // الطلب واختيار الموظف اليدوي لا يُمسّان أبدًا. يُصحّح أيضًا صورة أي اختيار
  // محفوظ بصورة قديمة/فارغة لتطابق لونه (نفس إصلاح #84 للسطور المدفوعة).
  useEffect(() => {
    const autoGiftLines = (previewData?.lineItems || []).filter(
      (l) => l.isAutoAddedOfferGift && l.offerId,
    );
    if (!autoGiftLines.length) return;
    const additions = {};
    const corrections = {};
    for (const line of autoGiftLines) {
      const key = getOfferGiftSelectionKey(line.offerId, {
        handle: line.productHandle,
        productHandle: line.productHandle,
        id: line.productId,
        productId: line.productId,
      });
      const product = productsById[String(line.productId)] || null;
      const existing = offerGiftSelections[key];
      if (existing) {
        const rightImage = product ? colorImageFor(product, existing.selectedColor) : "";
        if (product && rightImage && rightImage !== existing.image) {
          corrections[key] = { ...existing, image: rightImage };
        }
        continue;
      }
      const picked = product ? pickDefaultGiftVariant(product, paidColors) : null;
      if (picked) {
        additions[key] = {
          productId: String(line.productId || ""),
          productHandle: String(line.productHandle || ""),
          selectedColor: picked.color,
          selectedSize: picked.size,
          image: colorImageFor(product, picked.color),
        };
      }
    }
    const merged = { ...additions, ...corrections };
    if (Object.keys(merged).length) {
      setOfferGiftSelections((prev) => ({ ...prev, ...merged }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewData, productsById, paidColors, offerGiftSelections]);

  // صور هدايا الاختيار المهيَّأة من الطلب: تصحَّح من بيانات المنتج لتطابق
  // لونها (طلبات قديمة قد تحمل صورة فارغة/افتراضية).
  useEffect(() => {
    if (!giftSelections.length) return;
    let changed = false;
    const corrected = giftSelections.map((g) => {
      const product = productsById[String(g.id)] || null;
      const rightImage = product ? colorImageFor(product, g.selectedColor) : "";
      if (product && rightImage && rightImage !== g.image) {
        changed = true;
        return { ...g, image: rightImage };
      }
      return g;
    });
    if (changed) setGiftSelections(corrected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productsById, giftSelections]);

  const manualError = useMemo(
    () =>
      validateManualOverride({
        manualTotal: manualTotal === "" ? null : manualTotal,
        computedTotal: previewData?.computedTotal,
        reason: manualTotalReason,
        role: profile?.role,
      }),
    [manualTotal, manualTotalReason, previewData, profile],
  );

  const unsatisfiedGiftOffers = (previewData?.eligibleSelectGiftOffers || []).filter(
    (offer) => !offer.satisfied,
  );
  const finalTotal = previewData ? previewData.total : null;
  const settlement = previewData?.settlement || null;
  const settlementAmount = previewData?.settlementAmount || 0;
  const needsSettlementConfirm = isOnline && settlementAmount > 0;
  const canReview =
    lines.length > 0 &&
    previewData !== null &&
    !previewLoading &&
    !manualError &&
    unsatisfiedGiftOffers.length === 0;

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
          quantity: picked.quantity,
          lineDiscount: null,
        },
      ]);
    }
    setPicker(null);
  };

  const addGiftSelection = (offer, product) => {
    const picked = pickDefaultGiftVariant(product, paidColors);
    if (!picked) {
      setError("لا يوجد لون متاح لهدية هذا المنتج حاليًا.");
      return;
    }
    setGiftSelections((prev) => [
      ...prev,
      {
        selectionId: newUid(),
        offerId: offer.id,
        id: String(product.id),
        productHandle: String(product.handle || ""),
        title: String(product.title || "منتج"),
        image: colorImageFor(product, picked.color),
        selectedColor: picked.color,
        selectedSize: picked.size,
      },
    ]);
    setGiftPickerOffer(null);
    setError("");
  };

  const copyOriginalCode = async () => {
    try {
      await navigator.clipboard.writeText(originalPromoCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      setPromoCode(originalPromoCode);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = buildPayload(false);
      if (needsSettlementConfirm) payload.confirmOnlineSettlement = true;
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
        const bostaRejected =
          body?.error === "bosta_update_rejected"
            ? `بوسطة رفضت تعديل الشحنة${body?.bostaStateLabel ? ` (الحالة الحالية: ${body.bostaStateLabel})` : ""} — مفيش أي حاجة اتحفظت. سيب البيانات زي ما هي، أو الغِ الشحنة وأنشئ واحدة جديدة من لوحة الشحن.`
            : "";
        setError(
          bostaRejected || body?.message || ERROR_AR[body?.error] || body?.error || "تعذّر حفظ التعديل.",
        );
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

  const autoGiftLines = (previewData?.lineItems || []).filter((l) => l.isAutoAddedOfferGift);
  const chosenGiftLines = (previewData?.lineItems || []).filter(
    (l) => l.isCustomerChoiceGiftSelection,
  );

  return (
    <div className="space-y-5">
      {/* تحذير إعادة الحساب */}
      {customerOnly ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm font-bold text-amber-900">
          الطلب «جاهز للشحن»: بيتعدّل بيانات العميل بس (الاسم، الهاتف، العنوان).
          السطور والأسعار والشحن وحالة الطلب ما بتتغيّرش. لو الطلب عنده شحنة
          بوسطة، التعديل بيتبعتلها على نفس رقم التتبع قبل الحفظ؛ ولو بوسطة رفضت
          (من «خارج للتسليم» وطالع) مش هيتم حفظ أي حاجة، وتقدر تلغي الشحنة
          وتعمل واحدة جديدة من لوحة الشحن.
        </div>
      ) : (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm font-bold text-blue-900">
          الطلب بيتحسب من الأول كأنه طلب جديد: العروض وأسعار المنتجات وإعدادات
          الشحن الشغالة دلوقتي (وقت التعديل) — مش وقت الطلب الأصلي. راجع شاشة
          المراجعة قبل الحفظ.
        </div>
      )}

      {/* بيانات العميل — القطع مش جزء من التعديل ده */}
      <div className="border border-gray-200 rounded-xl p-4 bg-white space-y-3">
        <div>
          <p className="text-sm font-black text-gray-900">بيانات العميل</p>
          <p className="text-xs text-gray-500 mt-1">
            الاسم والعنوان ورقم الهاتف. القطع والكميات في الأقسام اللي تحت.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">اسم العميل</span>
            <input
              type="text"
              value={customer.name}
              onChange={(e) => setCustomer((c) => ({ ...c, name: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">رقم الهاتف</span>
            <input
              type="tel"
              inputMode="tel"
              dir="ltr"
              value={customer.phone}
              onChange={(e) => setCustomer((c) => ({ ...c, phone: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-left"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">الهاتف البديل</span>
            <input
              type="tel"
              inputMode="tel"
              dir="ltr"
              value={customer.alternatePhone}
              onChange={(e) => setCustomer((c) => ({ ...c, alternatePhone: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-left"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">البريد الإلكتروني</span>
            <input
              type="email"
              dir="ltr"
              value={customer.email}
              onChange={(e) => setCustomer((c) => ({ ...c, email: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-left"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">عنوان الشارع</span>
            <input
              type="text"
              value={customer.address1}
              onChange={(e) => setCustomer((c) => ({ ...c, address1: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">
              تفاصيل العنوان (رقم العمارة، الدور، علامة مميزة)
            </span>
            <input
              type="text"
              value={customer.address2}
              onChange={(e) => setCustomer((c) => ({ ...c, address2: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">المدينة / المنطقة</span>
            <input
              type="text"
              value={customer.city}
              onChange={(e) => setCustomer((c) => ({ ...c, city: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-bold text-gray-600 mb-1">المحافظة</span>
            <select
              disabled={customerOnly}
              value={customer.province}
              onChange={(e) => setCustomer((c) => ({ ...c, province: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
            >
              {!customer.province && <option value="">اختر المحافظة</option>}
              {CUSTOMER_GOVERNORATES.map((governorate) => (
                <option key={governorate} value={governorate}>
                  {governorate}
                </option>
              ))}
              {customer.province && !CUSTOMER_GOVERNORATES.includes(customer.province) && (
                <option value={customer.province}>{customer.province}</option>
              )}
            </select>
          </label>
        </div>
        <p className="text-[11px] text-gray-500">
          {customerOnly
            ? "المحافظة مقفولة بعد التجهيز — تغييرها يحتاج إلغاء الشحنة وإعادة إنشاء الطلب للتوصيل."
            : "تغيير المحافظة بيعيد حساب الشحن على المحافظة الجديدة."}
        </p>
      </div>

      {/* السطور المدفوعة */}
      <div className="space-y-3">
        {lines.map((line) => (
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
                    max={line.lineDiscount.type === "percent" ? 100 : undefined}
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
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setPicker({ mode: "add" })}
        className="w-full px-4 py-3 border-2 border-dashed border-gray-300 rounded-xl text-sm font-bold text-gray-600 hover:border-[#008060] hover:text-[#008060]"
      >
        + إضافة منتج
      </button>

      {/* الهدايا التلقائية (من إعادة الحساب) */}
      {autoGiftLines.length > 0 && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-3">
          <p className="text-xs font-black text-emerald-900">
            هدايا العرض الحالية (حسب عروض دلوقتي) — اختَر اللون:
          </p>
          {autoGiftLines.map((line, i) => {
            const product = productsById[String(line.productId)] || null;
            const key = getOfferGiftSelectionKey(line.offerId, {
              handle: line.productHandle,
              productHandle: line.productHandle,
              id: line.productId,
              productId: line.productId,
            });
            const current =
              offerGiftSelections[key]?.selectedColor || String(line.selectedColor || "");
            const colors = product
              ? [
                  ...new Set(
                    (Array.isArray(product.variants) ? product.variants : [])
                      .filter((v) => getVariantBehavior(v?.inventoryStatus).canPurchase)
                      .map((v) => String(v?.option1Value || v?.option2Value || ""))
                      .filter(Boolean),
                  ),
                ]
              : [];
            // اللون المحفوظ يظهر دائمًا ضمن الخيارات حتى لو لم يعد قابلاً
            // للشراء (اختيار العميل الأصلي يُحفظ كما هو بقرار المالك).
            const colorOptions =
              current && !colors.includes(current) ? [current, ...colors] : colors;
            return (
              <div key={`${key}-${i}`} className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-gray-800">
                  {line.productTitle || line.name || "هدية"} × {Number(line.quantity) || 1}
                  {line.isFree ? " (مجانية)" : ""}
                </span>
                {colors.length > 0 ? (
                  <select
                    value={current}
                    onChange={(e) =>
                      setOfferGiftSelections((prev) => ({
                        ...prev,
                        [key]: {
                          ...prev[key],
                          selectedColor: e.target.value,
                          selectedSize: String(line.selectedSize || ""),
                          image: product ? colorImageFor(product, e.target.value) : "",
                        },
                      }))
                    }
                    className="px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                  >
                    {colorOptions.map((color) => (
                      <option key={color} value={color}>
                        {color}
                        {paidColors.has(normalizeText(color)) ? " (نفس لون المدفوع)" : ""}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs text-gray-500">اللون: {current || "—"}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* عروض اختيار الهدية */}
      {(previewData?.eligibleSelectGiftOffers || []).length > 0 && (
        <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 space-y-3">
          {(previewData?.eligibleSelectGiftOffers || []).map((offer) => {
            const offerSelections = giftSelections.filter((g) => g.offerId === offer.id);
            return (
              <div key={offer.id} className="space-y-2">
                <p className="text-xs font-black text-purple-900">
                  {offer.name}: الطلب مؤهل لـ {offer.requiredGiftQty} هدية —{" "}
                  {offer.satisfied ? "تم اختيارها ✓" : `اختَر ${offer.requiredGiftQty}`}
                </p>
                {offerSelections.map((gift) => (
                  <div key={gift.selectionId} className="flex items-center gap-2">
                    <span className="text-xs text-gray-700">
                      {gift.title} — {gift.selectedColor}
                      {gift.selectedSize ? ` / ${gift.selectedSize}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setGiftSelections((prev) =>
                          prev.filter((g) => g.selectionId !== gift.selectionId),
                        )
                      }
                      className="text-xs font-bold text-red-600 hover:underline"
                    >
                      حذف
                    </button>
                  </div>
                ))}
                {!offer.satisfied && (
                  <button
                    type="button"
                    onClick={() =>
                      setGiftPickerOffer(giftPickerOffer?.id === offer.id ? null : offer)
                    }
                    className="text-xs font-bold text-purple-700 hover:underline"
                  >
                    + اختيار هدية
                  </button>
                )}
                {giftPickerOffer?.id === offer.id && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {(offer.giftProductIds || []).map((pid) => {
                      const product = productsById[String(pid)];
                      if (!product) return null;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => addGiftSelection(offer, product)}
                          className="border border-gray-200 rounded-lg p-2 text-right bg-white hover:border-purple-400"
                        >
                          <span className="block text-xs font-bold text-gray-800 truncate">
                            {product.title || pid}
                          </span>
                          <span className="block text-[11px] text-gray-500">
                            {money(product.price)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {chosenGiftLines.length > 0 && (
            <p className="text-[11px] text-gray-500">
              ستُضاف للطلب: {chosenGiftLines.length} هدية مختارة.
            </p>
          )}
        </div>
      )}

      {/* كود الخصم */}
      <div className="border border-gray-200 rounded-xl p-4 bg-white space-y-2">
        <p className="text-sm font-black text-gray-900">كود خصم (اختياري)</p>
        {originalPromoCode && (
          <div className="flex flex-wrap items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            <span className="text-xs text-gray-600">
              العميل استخدم كود <span className="font-black">{originalPromoCode}</span> في
              الطلب الأصلي — طبّقه فقط لو لسه مستحقه.
            </span>
            <button
              type="button"
              onClick={copyOriginalCode}
              className="text-xs font-bold text-blue-700 hover:underline"
            >
              {copiedCode ? "اتنسخ ✓" : "نسخ الكود"}
            </button>
          </div>
        )}
        <input
          type="text"
          disabled={customerOnly}
          value={promoCode}
          onChange={(e) => setPromoCode(e.target.value)}
          placeholder="اكتب كود خصم ليُقيَّم على السلة المعدَّلة"
          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
          dir="ltr"
        />
        {previewData?.appliedPromo?.code && (
          <p className="text-xs font-bold text-emerald-700">
            الكود {previewData.appliedPromo.code} مطبَّق في إعادة الحساب.
          </p>
        )}
      </div>

      {/* خصم الطلب */}
      <div className="border border-gray-200 rounded-xl p-4 bg-white space-y-3">
        <p className="text-sm font-black text-gray-900">خصم يدوي على الطلب كله (فوق العروض)</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            disabled={customerOnly}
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
              disabled={customerOnly}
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
          {previewData && orderDiscount && (
            <span className="text-xs font-bold text-emerald-700">
              خصم الطلب: − {money(previewData.orderDiscountAmount)}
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
            الإجمالي المحسوب: {previewData ? money(previewData.computedTotal) : "—"} —
            التجاوز خصم فقط وبحد أقصى 200 جنيه، ويُسجَّل كخصم يدوي بسبب مكتوب.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="number"
              min={0}
              disabled={customerOnly}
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
        {previewLoading && <p className="text-xs text-gray-400">جارٍ إعادة الحساب…</p>}
        {previewData && (
          <>
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">الشحن</span>
              <span className="font-bold text-gray-800">
                {previewData.shipping === 0 ? "مجاني" : money(previewData.shipping)}
              </span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">إجمالي الخصومات</span>
              <span className="font-bold text-emerald-700">
                − {money(previewData.discountAmount)}
              </span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">الإجمالي بعد التعديل</span>
              <span className="font-black text-gray-900">{money(finalTotal)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">الفرق</span>
              <span
                className={`font-bold ${
                  finalTotal > oldTotal
                    ? "text-blue-700"
                    : finalTotal < oldTotal
                      ? "text-emerald-700"
                      : "text-gray-700"
                }`}
              >
                {finalTotal > oldTotal ? "+" : ""}
                {money(finalTotal - oldTotal)}
              </span>
            </div>
            {settlement && (
              <p className="text-xs font-bold text-gray-600 pt-1 border-t border-gray-100">
                التسوية: {SETTLEMENT_LABEL_AR[settlement]}
                {settlementAmount > 0 ? ` (${money(settlementAmount)})` : ""}
              </p>
            )}
          </>
        )}
        {!previewData && !previewLoading && lines.length > 0 && (
          <p className="text-xs font-bold text-red-600">المعاينة غير متاحة — راجع الخطأ.</p>
        )}
        {unsatisfiedGiftOffers.length > 0 && (
          <p className="text-xs font-bold text-purple-700">
            الطلب مؤهل لعرض هدية — اختَر الهدايا المطلوبة قبل المراجعة.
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
      {showReview && previewData && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" dir="rtl">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg my-6">
            <div className="px-5 py-4 border-b border-gray-100">
              <h3 className="font-black text-base text-gray-900">مراجعة التعديل قبل الحفظ</h3>
              <p className="text-xs text-gray-500 mt-1">
                الإجماليات محسوبة بالعروض والإعدادات الشغالة وقت التعديل — الحفظ
                نهائي ويُسجَّل في سجل الطلب.
              </p>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <p className="text-xs font-black text-gray-700 mb-1">سطور الطلب بعد التعديل:</p>
                {previewData.lineItems.map((l, i) => (
                  <p key={i} className="text-sm text-gray-700">
                    {l.isOfferBenefitLine || l.isOfferBenefit || l.isCustomerChoiceGiftSelection
                      ? "🎁 "
                      : ""}
                    {l.productTitle || l.name || "منتج"} — {l.selectedColor || ""}{" "}
                    {l.selectedSize || ""} × {Number(l.quantity ?? l.qty) || 1} —{" "}
                    {money(toAmount(l.price) * (Number(l.quantity ?? l.qty) || 1))}
                    {l.isFree === true ? " (هدية مجانية)" : ""}
                  </p>
                ))}
              </div>

              {previewData.customerChanges?.length > 0 && (
                <div className="border-t border-gray-100 pt-3">
                  <p className="text-xs font-black text-gray-700 mb-1">بيانات العميل بعد التعديل:</p>
                  {previewData.customerChanges.map((change) => (
                    <p key={change.field} className="text-xs text-gray-600">
                      {change.label}: من «{change.from || "فارغ"}» إلى «{change.to || "فارغ"}»
                    </p>
                  ))}
                </div>
              )}

              <div className="border-t border-gray-100 pt-3 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الإجمالي القديم</span>
                  <span className="font-bold">{money(oldTotal)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الشحن الجديد</span>
                  <span className="font-bold">
                    {previewData.shipping === 0 ? "مجاني" : money(previewData.shipping)}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الإجمالي الجديد</span>
                  <span className="font-black text-base">{money(finalTotal)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">الفرق</span>
                  <span className="font-bold">
                    {finalTotal > oldTotal ? "+" : ""}
                    {money(finalTotal - oldTotal)}
                  </span>
                </div>
                <p className="text-xs font-bold text-gray-600">
                  التسوية: {SETTLEMENT_LABEL_AR[settlement]}
                  {settlementAmount > 0 ? ` (${money(settlementAmount)})` : ""}
                </p>
                {previewData.appliedPromo?.code && (
                  <p className="text-xs font-bold text-emerald-700">
                    كود مطبَّق: {previewData.appliedPromo.code}
                  </p>
                )}
                {manualTotal !== "" && previewData.manualAdjustment > 0 && (
                  <p className="text-xs font-bold text-amber-700">
                    تجاوز يدوي: خصم {money(previewData.manualAdjustment)} — السبب:{" "}
                    {manualTotalReason}
                  </p>
                )}
                {reason.trim() && (
                  <p className="text-xs text-gray-600">السبب: {reason.trim()}</p>
                )}
              </div>

              {needsSettlementConfirm && (
                <label className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmSettlement}
                    onChange={(e) => setConfirmSettlement(e.target.checked)}
                    className="mt-1"
                  />
                  <span className="text-xs font-bold text-amber-800">
                    {settlement === "online_refund"
                      ? `أؤكد أنني سأرد ${money(settlementAmount)} للعميل يدويًا (خارج النظام).`
                      : `أؤكد أنني سأحصّل ${money(settlementAmount)} من العميل يدويًا (خارج النظام).`}
                  </span>
                </label>
              )}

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
                disabled={saving || (needsSettlementConfirm && !confirmSettlement)}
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
