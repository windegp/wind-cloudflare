"use client";

import { CITY_CLEARED_NOTE, cityAfterGovernorateChange } from "@/lib/checkoutCityClear";
import { buildKashierCheckoutUrl } from "@/lib/kashierCheckoutUrl";
import { getKashierMessageName, isKashierCloseMessage } from "@/lib/kashierModalMessage";
import { durableCheckoutEnabled, getBrowserCheckoutAttempt, shouldReplaySavedRequest } from "@/lib/checkoutAttemptBrowser";
import React, { useState, useEffect, useRef } from 'react';
import { useCart } from "../../context/CartContext";
import { usePathname } from 'next/navigation';
import { resolveLiveSubscriberDisplay } from "@/lib/subscriberDiscount";
import { cartMatchesRecoveryItems, shouldSaveCartRecovery } from "@/lib/cartRecovery";
import { countCheckoutDisplayPieces } from "@/lib/cartCalculations";
import { buildPromoQuoteFingerprint } from "@/lib/promoQuotePreview";
import { consumeCompletedOrderExit } from "@/lib/completedOrderExit";
import { usePageReady, useGlobalLoader } from "../../context/GlobalLoaderContext";
import { useRouter } from 'next/navigation';
import Link from "next/link";
// 🔥 استدعاء الفايربيس — إصدار خفيف مخصص للـ checkout فقط
// يستورد firebase/firestore/lite فقط بدون storage/auth/database
// لتجنب مشاكل Edge Runtime في Cloudflare
import { getDb } from "@/lib/firebase-checkout";
import { doc, setDoc, deleteDoc, updateDoc, increment } from "firebase/firestore/lite";
import { ChevronDown, Info, CheckCircle2, Phone, ShoppingBag, Shield, Tag, ChevronLeft, Truck, CreditCard, Banknote, Smartphone, X, Lock } from '@/components/icons-extra';
import { SHIPPING_COST } from '@/lib/constants';
import { fbPixel, fbTrack, getOrCreateExternalId } from "@/lib/fbTrack";
import { ttTrack, buildTtUserData } from "@/lib/ttTrack";
import { getCatalogId } from "@/lib/catalogId";
import { gaBeginCheckout, gaPurchase } from "@/lib/gaTrack";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import { buildCheckoutMetaUserData } from "@/lib/metaEventData";
import { getCairoTimestamp } from '@/lib/analytics-helpers';
import { applyCodCustomerProfileUpdate } from '@/lib/checkoutCustomerProfile';
import AreaSuggestions, { AreaConfirmButton, useAreaSearch } from '@/components/checkout/AreaSuggestions';
import { CHECKOUT_FIELD_MESSAGES, focusCheckoutField, getCheckoutFieldErrors } from '@/lib/checkoutFieldErrors';
import { getPayLine } from '@/lib/checkoutPayLine';
import { SHIPPING_NOTE_TEXT, governorateReallyChanged, hasGovernorateShippingChange, mergePendingBaseline, pickNoteBaseline } from '@/lib/checkoutShippingNote';
import { createSubmitGuard } from "@/lib/submitGuard";
import { resolveCheckoutEnterAction } from "@/lib/checkoutEnterKey";
import { CHECKOUT_PROMO_KEY, FAILED_PAYMENT_TEXT, readFailedPaymentReturn } from "@/lib/failedPaymentReturn";
import { resolveFailureCheck } from "@/lib/failureRecovery";

// Helper function to handle Firebase errors
async function hashSHA256(text) {
  if (!text) return undefined;
  const cleaned = text.trim().toLowerCase();
  const encoder = new TextEncoder();
  const data = encoder.encode(cleaned);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

function handleFirebaseError(error, operation) {
  console.error(`Firebase ${operation} error:`, error);
  
  if (error.code === 'permission-denied') {
    return 'Error: Permission denied. Please check your access rights.';
  } else if (error.code === 'unavailable') {
    return 'Error: Service temporarily unavailable. Please try again.';
  } else if (error.code === 'deadline-exceeded') {
    return 'Error: Request timeout. Please check your connection and try again.';
  }
  
  return `Error: ${error.message || 'Unknown error occurred'}`;
}

const governorates = [
  "القاهرة", "الجيزة", "الإسكندرية", "الدقهلية", "القليوبية", "الشرقية", "المنوفية", "الغربية", "البحيرة", "دمياط", "بورسعيد", "السويس", "الإسماعيلية", "كفر الشيخ", "الفيوم", "بني سويف", "المنيا", "أسيوط", "سوهاج", "قنا", "الأقصر", "أسوان", "البحر الأحمر", "الوادي الجديد", "مطروح", "شمال سيناء", "جنوب سيناء"
];

// رسالة قصيرة تحت الحقل الناقص، بتختفي أول ما العميل يكتب.
const FieldError = ({ message }) =>
  message ? (
    <p role="alert" className="text-red-500 text-xs mt-1 pr-1 flex items-center gap-1">
      <span aria-hidden="true">⚠</span> {message}
    </p>
  ) : null;

const InputField = ({ label, error, children }) => (
  <div className="relative">
    {children}
    {error && (
      <p className="text-red-500 text-xs mt-1 flex items-center gap-1">
        <span>⚠</span> هذا الحقل مطلوب
      </p>
    )}
  </div>
);

// ============================================================
// مكوّن الـ iFrame Modal — يظهر فوق الصفحة عند الدفع بالكارت
// ============================================================
function KashierIframeModal({ iframeData, onClose }) {
  const iframeRef = useRef(null);

  // ── بناء رابط كاشير iFrame ──
  const kashierUrl = buildKashierCheckoutUrl(iframeData);  // ← يخبر كاشير إنه شغال داخل iFrame

  // ── إغلاق بـ Escape + رسالة الإغلاق من كاشير (X بتاع كاشير) ──
  useEffect(() => {
    const handleEsc = (e) => { if (e.key === 'Escape') onClose(); };
    const handleMessage = (e) => {
      const name = getKashierMessageName(e);
      if (name !== null) console.log('[kashier-modal] message from Kashier:', name);
      if (isKashierCloseMessage(e)) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    window.addEventListener('message', handleMessage);
    document.body.style.overflow = 'hidden'; // منع scroll الصفحة
    return () => {
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('message', handleMessage);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  return (
    // ── Overlay ──
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {/* ── Modal Container: يبدأ من شريط كاشير الأزرق، والإغلاق بـ X كاشير ── */}
      <div className="relative w-full max-w-[560px] bg-white rounded-2xl overflow-hidden shadow-2xl"
           style={{ height: 'min(760px, calc(100dvh - 16px))' }}>
        {/* ── iFrame ── */}
        <iframe
          ref={iframeRef}
          src={kashierUrl}
          title="Kashier Payment"
          width="100%"
          style={{ height: '100%', border: 'none', display: 'block' }}
          allow="payment"
          sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-top-navigation"
        />
      </div>
    </div>
  );
}

// ============================================================
// الصفحة الرئيسية — CheckoutPage
// ============================================================
export default function CheckoutPage() {
  const pathname = usePathname();
  const { 
    cartItems, 
    clearCart, 
    subtotal,
    discount,
    shipping, 
    total, 
    applyPromoCode,
    removePromoCode,
    discountError,
    setDiscountError,
    appliedPromo,
    promoQuotePreview,
    promoLoading,
    isFirstOrder,
    setIsFirstOrder,
    shippingSettings,
    setSelectedGovernorate,
    discountSource,
    discountLines,
    promoAmount,
    stackedFirstOrderAmount,
    appliedOffer,
    offerBenefits,
    offerGiftSelections,
    customerChoiceGiftSelections,
    cartItemsLoaded,
  } = useCart();
  
  const { signalPageReady } = usePageReady();
  const { isVisible: loaderActive } = useGlobalLoader();

    const SHIPPING_COST = shipping;
  const finalTotal    = total;
  const productsAfterDiscount = Math.max(0, Number(subtotal || 0) - Number(discount || 0));

  // عرض كل قطعة مستفيدة كسطر مستقل في ملخص الدفع.
  const paidCheckoutDisplayRows = cartItems.flatMap((item, cartIndex) => {
    const benefitLine = (offerBenefits?.lines || []).find((line) => line.cartIndex === cartIndex);
    if (!benefitLine) return [{ ...item, displayKey: `${cartIndex}-regular` }];
    const rows = [];
    if (benefitLine.regularQty > 0) {
      rows.push({ ...item, qty: benefitLine.regularQty, displayKey: `${cartIndex}-regular` });
    }
    benefitLine.discountedUnits.forEach((unit, unitIndex) => {
      const giftSelection = unit.autoAdded
        ? (offerGiftSelections?.[unit.giftKey] || {})
        : {};
      rows.push({
        ...item,
        ...(unit.autoAdded ? {
          selectedColor: giftSelection.selectedColor ?? item.selectedColor,
          selectedSize: giftSelection.selectedSize ?? item.selectedSize,
          image: giftSelection.image || item.image,
        } : {}),
        qty: 1,
        price: unit.finalPrice,
        originalOfferPrice: unit.originalPrice,
        isOfferBenefit: true,
        isFreeOfferBenefit: unit.free,
        isAutoAddedOfferGift: unit.autoAdded === true,
        offerGiftKey: unit.autoAdded ? unit.giftKey : undefined,
        displayKey: `${cartIndex}-benefit-${unitIndex}`,
      });
    });
    return rows;
  });

  const customerChoiceGiftCheckoutRows =
    offerBenefits?.type === "buy_x_get_y_select_gift"
      ? (offerBenefits.giftLines || []).flatMap((giftLine) => {
          const selection = customerChoiceGiftSelections[giftLine.selectionIndex];
          if (!selection) return [];
          const unitBenefit = giftLine.discountedUnits?.[0] || null;
          return [{
            ...selection,
            qty: 1,
            price: unitBenefit ? unitBenefit.finalPrice : selection.price,
            originalOfferPrice: unitBenefit?.originalPrice,
            isOfferBenefit: Boolean(unitBenefit),
            isFreeOfferBenefit: Boolean(unitBenefit?.free),
            isCustomerChoiceGiftSelection: true,
            displayKey: `customer-choice-gift-${selection.selectionId}`,
          }];
        })
      : [];
  const checkoutDisplayRows = [...paidCheckoutDisplayRows, ...customerChoiceGiftCheckoutRows];
  // عدد القطع في الملخص المقفول: من أسطر العرض نفسها عشان يعدّ القطع
  // المجانية الإضافية (٣+١) وهدايا اختيار العميل ويطابق القايمة المفتوحة.
  const checkoutPieceCount = countCheckoutDisplayPieces(checkoutDisplayRows);

  // اسم سطر الخصم في ملخص الطلب
  const discountLabel = discountSource === 'offer'
    ? `عرض: ${appliedOffer?.name || 'خصم'}`
    : appliedPromo?.type === 'coupon_fixed'
      ? `قسيمة شراء: ${appliedPromo.code || ''}`
      : (appliedPromo?.type && appliedPromo.type !== 'free_shipping' ? 'خصم الكود' : 'خصم الطلب الأول 🎉');

  // بيانات المنتجات المدفوعة للسلة المتروكة. في عرض اختيار الهدايا نفصل
  // الوحدات المجانية من المشتريات نفسها حتى يطابق التفصيل الإجمالي المحسوب.
  const paidOrderLineItems = cartItems.flatMap((item, cartIndex) => {
    const currentPrice = Number.parseFloat(item.price) || 0;
    const rawCompareAtPrice = Number.parseFloat(item.compareAtPrice);
    const compareAtPrice =
      Number.isFinite(rawCompareAtPrice) && rawCompareAtPrice > currentPrice
        ? rawCompareAtPrice
        : null;
    const baseLine = {
      productId: String(item.id ?? item.productId ?? item.handle ?? ''),
      productHandle: String(item.handle ?? item.productId ?? item.id ?? ''),
      productTitle: item.title || item.name || '',
      name: `${item.title || item.name || 'منتج'}${item.selectedSize ? ' - ' + item.selectedSize : ''}`,
      selectedSize: item.selectedSize || '',
      selectedColor: item.selectedColor || '',
      image: item.image || item.images?.[0] || item.mainImage || '',
    };

    const choiceGiftBenefitLine = offerBenefits?.type === "buy_x_get_y_select_gift"
      ? (offerBenefits.lines || []).find((line) => line.cartIndex === cartIndex)
      : null;
    if (!choiceGiftBenefitLine) {
      return [{
        ...baseLine,
        price: currentPrice,
        compareAtPrice,
        quantity: Number(item.qty) || 1,
      }];
    }

    const lines = [];
    if (choiceGiftBenefitLine.regularQty > 0) {
      lines.push({
        ...baseLine,
        price: currentPrice,
        compareAtPrice,
        quantity: choiceGiftBenefitLine.regularQty,
      });
    }
    choiceGiftBenefitLine.discountedUnits
      .filter((unit) => unit.autoAdded !== true)
      .forEach((unit) => {
        lines.push({
          ...baseLine,
          price: unit.finalPrice,
          compareAtPrice: unit.originalPrice,
          originalPrice: unit.originalPrice,
          unitDiscount: unit.discount,
          quantity: 1,
          isOfferBenefit: true,
          isFree: unit.free,
          isFreeOfferBenefit: unit.free,
        });
      });
    return lines;
  });

  const autoGiftOrderLineItems = (offerBenefits?.lines || []).flatMap((line) => {
    const sourceItem = cartItems[line.cartIndex];
    if (!sourceItem) return [];
    return line.discountedUnits
      .filter((unit) => unit.autoAdded === true)
      .map((unit) => {
        const selection = offerGiftSelections?.[unit.giftKey] || {};
        return {
          productId: String(sourceItem.id ?? sourceItem.productId ?? sourceItem.handle ?? ''),
          productHandle: String(sourceItem.handle ?? sourceItem.productId ?? sourceItem.id ?? ''),
          productTitle: sourceItem.title || sourceItem.name || '',
          name: `${sourceItem.title || sourceItem.name || 'منتج'}${selection.selectedSize || sourceItem.selectedSize ? ' - ' + (selection.selectedSize || sourceItem.selectedSize) : ''}`,
          price: Math.max(0, Number(unit.finalPrice) || 0),
          compareAtPrice: Number(unit.originalPrice) || null,
          quantity: 1,
          selectedSize: selection.selectedSize ?? sourceItem.selectedSize ?? '',
          selectedColor: selection.selectedColor ?? sourceItem.selectedColor ?? '',
          image: selection.image || sourceItem.image || sourceItem.images?.[0] || sourceItem.mainImage || '',
          isAutoAddedOfferGift: true,
        };
      });
  });

  const customerChoiceGiftOrderLineItems =
    offerBenefits?.type === "buy_x_get_y_select_gift"
      ? (offerBenefits.giftLines || []).flatMap((giftLine) => {
          const selection = customerChoiceGiftSelections[giftLine.selectionIndex];
          if (!selection) return [];
          const baseLine = {
            productId: String(selection.id ?? selection.productId ?? selection.handle ?? ""),
            productHandle: String(selection.handle ?? selection.productHandle ?? selection.id ?? ""),
            productTitle: selection.title || selection.name || "",
            name: `${selection.title || selection.name || "منتج"}${selection.selectedSize ? " - " + selection.selectedSize : ""}`,
            selectedSize: selection.selectedSize || "",
            selectedColor: selection.selectedColor || "",
            image: selection.image || selection.images?.[0] || selection.mainImage || "",
            isCustomerChoiceGiftSelection: true,
            giftSelectionId: selection.selectionId,
          };
          const rows = [];
          if (giftLine.regularQty > 0) {
            rows.push({
              ...baseLine,
              price: Number(selection.price) || 0,
              compareAtPrice: selection.compareAtPrice || null,
              quantity: giftLine.regularQty,
            });
          }
          giftLine.discountedUnits.forEach((unit) => {
            rows.push({
              ...baseLine,
              price: unit.finalPrice,
              compareAtPrice: unit.originalPrice,
              quantity: 1,
              isOfferBenefit: true,
              isFree: unit.free,
              isFreeOfferBenefit: unit.free,
            });
          });
          return rows;
        })
      : [];

  const orderLineItems = [
    ...paidOrderLineItems,
    ...autoGiftOrderLineItems,
    ...customerChoiceGiftOrderLineItems,
  ];

  // ملخص مالي محفوظ مع الطلب
  const originalSubtotal = orderLineItems.reduce(
    (sum, item) => sum + (item.compareAtPrice ?? item.price) * item.quantity,
    0
  );

  const productDiscountTotal = orderLineItems.reduce(
    (sum, item) =>
      sum + Math.max(0, (item.compareAtPrice ?? item.price) - item.price) * item.quantity,
    0
  );

    // تحديد نوع الخصم النقدي الفعلي، بشكل مستقل عن الشحن المجاني
  const hasOfferDiscount = Boolean(
    discountSource === 'offer' &&
    Number(discount) > 0
  );

  const hasPromoDiscount = Boolean(
    appliedPromo?.valid &&
    appliedPromo.type !== 'free_shipping' &&
    Number(discount) > 0 &&
    discountSource === 'promo'
  );

  const hasFirstOrderDiscount = Boolean(
    Number(discount) > 0 &&
    isFirstOrder &&
    !hasPromoDiscount &&
    discountSource === 'first_order'
  );

  const isFreeShippingPromo = Boolean(
    appliedPromo?.valid &&
    appliedPromo.type === 'free_shipping'
  );

  const orderFinancialSnapshot = {
    "Original Subtotal": originalSubtotal,
    "Product Discount Total": productDiscountTotal,
    "Discount Amount": Math.max(0, Number(discount) || 0),

    "Discount Type": hasOfferDiscount
      ? 'offer'
      : hasPromoDiscount
      ? appliedPromo.type || 'promo'
      : hasFirstOrderDiscount
        ? 'first_order'
        : isFreeShippingPromo
          ? 'free_shipping'
          : '',

    "Discount Label": hasOfferDiscount
      ? `عرض: ${appliedOffer?.name || ''}`.trim()
      : hasPromoDiscount
      ? `كود الخصم ${appliedPromo.code || ''}`.trim()
      : hasFirstOrderDiscount
        ? 'خصم الطلب الأول'
        : isFreeShippingPromo
          ? 'شحن مجاني'
          : '',

    "Discount Percent": hasPromoDiscount && appliedPromo.type === 'percent'
      ? Number(appliedPromo.value) || 0
      : hasFirstOrderDiscount
        ? Number(shippingSettings?.firstOrderDiscount) || 0
        : 0,

    "Free Shipping Applied": Number(shipping) === 0,

    // كتابة قيمة فارغة عند إزالة الكود لمسح القيمة القديمة مع merge
    "Discount Code": (hasOfferDiscount && appliedPromo?.type !== 'free_shipping') ? '' : (appliedPromo?.code || ''),

    // العرض التلقائي المطبّق (فارغ لو الخصم من كود أو طلب أول)
    "Offer Id": hasOfferDiscount ? (appliedOffer?.id || '') : '',
    "Offer Name": hasOfferDiscount ? (appliedOffer?.name || '') : ''
  };

  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [showAllIcons, setShowAllIcons] = useState(false);
  const [discountCode, setDiscountCode] = useState('');
  const [paymentFailed, setPaymentFailed] = useState(false);
  const failedPromoRef = useRef(null);
  const paymentFailedRef = useRef(null);

  // ── الرجوع من بوابة الدفع بعد فشل: نعيد البيانات ونتأكد أنه لم يُدفع ──
  useEffect(() => {
    let back = null;
    try { back = readFailedPaymentReturn(window.location.search, window.sessionStorage); } catch { return; }
    if (!back) return;
    // لو البوابة رجعت داخل الـ iframe نفسه، نخرج منه للصفحة الأصلية.
    if (window.top !== window.self) { window.top.location.replace(window.location.href); return; }
    window.history.replaceState(null, '', '/checkout');
    setPaymentFailed(true);
    setPaymentMethod("card");
    if (back.formData) {
      setFormData((prev) => ({ ...prev, ...back.formData }));
      if (back.formData.governorate) setSelectedGovernorate(back.formData.governorate);
      if (back.promoCode) {
        setDiscountCode(back.promoCode);
        failedPromoRef.current = { code: back.promoCode, email: back.formData.email, phone: back.formData.phone };
      }
    }
    if (!back.orderId || !back.quoteToken) return;
    fetch('/api/checkout-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ orderId: back.orderId, quoteToken: back.quoteToken }),
    }).then(async (response) => {
      const result = await response.json().catch(() => ({}));
      const outcome = resolveFailureCheck({ ok: response.ok, status: result?.status, orderId: back.orderId });
      if (outcome.redirectTo) window.location.replace(outcome.redirectTo);
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // عميل جوجل: نملأ الحقول الفارغة فقط من بياناته المحفوظة.
  useEffect(() => {
    fetch('/api/account/profile', { cache: 'no-store' })
      .then((response) => response.json())
      .then(({ signedIn, profile }) => {
        if (!signedIn || !profile) return;
        setFormData((prev) => {
          const next = { ...prev };
          for (const [key, value] of Object.entries(profile)) {
            // المحافظة لها قيمة افتراضية: تتغير فقط لو العنوان لسه فارغ.
            if (value && key in next && (!next[key] || (key === 'governorate' && !prev.address))) next[key] = value;
          }
          return next;
        });
        if (profile.governorate && profile.address) setSelectedGovernorate(profile.governorate);
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!paymentFailed || !cartItemsLoaded) return;
    const promo = failedPromoRef.current;
    failedPromoRef.current = null;
    if (promo) applyPromoCode(promo.code, promo.email, promo.phone);
    paymentFailedRef.current?.scrollIntoView({ block: 'center' });
  }, [paymentFailed, cartItemsLoaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [payAreaSummaryOpen, setPayAreaSummaryOpen] = useState(false);

  // ── state جديد للـ iFrame ──
  const [iframeData, setIframeData] = useState(null);

  const [formData, setFormData] = useState({
    email: '',
    firstName: '',
    lastName: '',
    address: '',
    landmark: '',
    city: '',
    governorate: 'القاهرة',
    postalCode: '',
    phone: '',
    altPhone: ''
  });

  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');

  // ── اقتراحات مناطق بوسطة فوق حقل المدينة (اختيارية) ──
  // العميل بيكتب أي حاجة ويكمّل عادي، أو يختار منطقة من كل المحافظات
  // فيتكتب اسمها العربي في نفس الحقل النصي، والمحافظة تتحدد معاها.
  // المحافظة تفضل قابلة للتعديل، ومفيش ids بتتخزن ومفيش تغيير في حفظ
  // الطلب. تغيير المحافظة بيعمل quote جديد من السيرفر (شوف تحت).
  // هل نص المدينة جه من اختيار اقتراح؟ ولو اتمسحت بسبب تغيير المحافظة نعرض تنبيه.
  const [cityFromPick, setCityFromPick] = useState(false);
  const [cityClearedNote, setCityClearedNote] = useState(false);
  const areaSearch = useAreaSearch({
    value: formData.city,
    endpoint: "/api/bosta/area-search",
    // تأكيد النص زي ما هو: بيتحسب نص العميل نفسه فمفيش مسح عند تغيير المحافظة.
    onConfirm: () => { setCityFromPick(false); setCityClearedNote(false); },
    // البحث دايمًا في كل المحافظات: مش بنمرّر المحافظة المختارة للسيرفر.
    onPick: (area) => {
      const name = String(area?.name || "");
      const governorate = String(area?.governorate || "");
      setFormData((prev) => ({
        ...prev,
        city: name || prev.city,
        governorate: governorate || prev.governorate,
      }));
      setErrors((prev) => (prev.city ? { ...prev, city: false } : prev));
      setCityFromPick(Boolean(name));
      setCityClearedNote(false);
      if (governorate && governorateReallyChanged(formData.governorate, governorate)) {
        // بنسجّل السعر اللي العميل شايفه دلوقتي قبل ما المحافظة تتغيّر،
        // عشان نقارن بيه سعر السيرفر الجديد بعد كده.
        beginGovernorateRequote(formData.governorate, shownShipping);
        setSelectedGovernorate(governorate);
      }
    },
  });

  // Signal readiness for GlobalLoader
  const checkoutEventSentRef = useRef(false);
  useEffect(() => {
  signalPageReady();
  // 🔥 نرسل الحدث مرة واحدة فقط، وبعد توفر عناصر السلة فعلياً (لتجنب content_ids فاضية بسبب stale closure)
  if (cartItems.length > 0 && !checkoutEventSentRef.current) {
    checkoutEventSentRef.current = true;
    fbTrack("InitiateCheckout", {
      value: finalTotal,
      currency: "EGP",
      num_items: cartItems.reduce((s, it) => s + it.qty, 0),
      // 🔥 نفس getCatalogId المستخدَمة في الكتالوج و ProductView.js — كل
      // عنصر في السلة يحمل selectedColor بالفعل (مخزَّن من addToCart)،
      // فنستخدمه لتوليد نفس g:id الخاص بلونه بالضبط.
      content_ids: cartItems
        .filter(it => it.handle || it.id)
        .map(it => getCatalogId(it.handle || it.id, it.selectedColor)),
      content_type: "product",
      contents: cartItems
        .filter(it => it.handle || it.id)
        .map((it) => ({
          id: getCatalogId(it.handle || it.id, it.selectedColor),
          quantity: Number(it.qty) || 1,
          item_price: Number(it.price) || 0,
        })),
    });
    ttTrack("InitiateCheckout", {
      value: finalTotal,
      currency: "EGP",
      num_items: cartItems.reduce((s, it) => s + it.qty, 0),
      content_ids: cartItems
        .filter(it => it.handle || it.id)
        .map(it => getCatalogId(it.handle || it.id, it.selectedColor)),
    }); // TikTok — مستقل تمامًا عن fbTrack أعلاه
    gaBeginCheckout(cartItems, finalTotal);
  }
}, [pathname, signalPageReady, cartItems]);

  // 🔥 توحيد رقم الطلب من البداية (استراتيجية المستند الواحد)
  const durableCheckout = durableCheckoutEnabled();
  const activeOrderIdRef = useRef(null);
  if (!activeOrderIdRef.current && typeof window !== 'undefined') {
    if (durableCheckout) {
      try { activeOrderIdRef.current = getBrowserCheckoutAttempt(window.sessionStorage); }
      catch (_) { activeOrderIdRef.current = "STORAGE_UNAVAILABLE"; }
    } else {
      activeOrderIdRef.current = `WIND-${Date.now().toString().slice(-5)}-${Math.random().toString(36).substring(2, 4).toUpperCase()}`;
    }
  }
  const activeOrderId = activeOrderIdRef.current;

  // ── استرجاع سلة متروكة بتوكن سري (لينك واتساب) ─────────────────────
  // العلامة بتتخزن في localStorage بواسطة CartRestore. التكريم الفعلي
  // للأسعار بيتم على السيرفر؛ هنا بنمرّر التوكن بس مع طلبات التسعير.
  const [cartRecovery, setCartRecovery] = useState(null);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("wind_cart_recovery");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.token && Array.isArray(parsed?.items) && Date.parse(parsed.expiresAt || "") > Date.now()) {
        setCartRecovery(parsed);
      } else {
        window.localStorage.removeItem("wind_cart_recovery");
      }
    } catch { /* تخزين تالف: نتجاهل */ }
  }, []);

  // ── رجوع من صفحة الشكر بعد طلب مكتمل → الرئيسية ─────────────────────
  // صفحة الشكر بتزرع علامة مرة واحدة. لو العميل رجع Back لشيك آوت فاضي
  // بعد طلب مكتمل، نحوّله للرئيسية بدل صفحة فاضية مربكة. العلامة بتتستهلك
  // مع أول تحميل للشيك آوت في كل الأحوال، والتحويل بيحصل بس لو السلة
  // فاضية — لو فيها منتجات (زي لينك استرجاع السلة) بنكمل عادي.
  useEffect(() => {
    if (!cartItemsLoaded) return;
    const completed = consumeCompletedOrderExit(window.sessionStorage);
    if (completed && cartItems.length === 0) router.replace("/");
  }, [cartItemsLoaded, cartItems.length, router]);

  // ── تعبئة الفورم ببيانات التواصل من لينك استرجاع السلة ─────────────
  // CartRestore خزّن البيانات اللي العميل كتبها وقت التخلي. بنعبّي الخانات
  // الفاضية بس (ومحافظة العميل لو اتخزّنت)، وبنمسح النسخة بعد الاستخدام.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("wind_cart_recovery_contact");
      if (!raw) return;
      window.localStorage.removeItem("wind_cart_recovery_contact");
      const contact = JSON.parse(raw);
      if (!contact || typeof contact !== "object") return;
      setFormData((prev) => {
        const next = { ...prev };
        for (const [field, value] of Object.entries(contact)) {
          if (typeof value !== "string" || !value || !(field in next)) continue;
          if (field === "governorate" || !next[field]) next[field] = value;
        }
        return next;
      });
    } catch { /* تخزين تالف: نتجاهل */ }
  }, []);

  // العلامة صالحة بس لو السلة الحالية مطابقة للقطة والعميل ماكتبش كود مختلف.
  // أي اختلاف بيمسح العلامة ويرجّع التسعير الحالي تلقائياً.
  const activeRecovery = (() => {
    if (!cartRecovery) return null;
    if (!cartMatchesRecoveryItems(cartItems, cartRecovery.items)) return null;
    const typedCode = String(appliedPromo?.code || "").trim().toUpperCase();
    if (typedCode && typedCode !== String(cartRecovery.promoCode || "").trim().toUpperCase()) return null;
    return cartRecovery;
  })();

  useEffect(() => {
    if (cartRecovery && !activeRecovery) {
      setCartRecovery(null);
      try { window.localStorage.removeItem("wind_cart_recovery"); } catch { /* ignore */ }
    }
  }, [cartRecovery, activeRecovery]);

  // ── عرض خصم المشتركين قبل تأكيد الطلب ─────────────────────────
  // للعرض فقط: السيرفر بيحسب الخصم الحقيقي عند التأكيد، وده اللي بيتعتمد دايماً.
  const [subscriptionRevision, setSubscriptionRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setSubscriptionRevision(value => value + 1);
    window.addEventListener("wind:subscribed", refresh);
    return () => window.removeEventListener("wind:subscribed", refresh);
  }, []);
  const [liveQuote, setLiveQuote] = useState(null);
  const liveQuoteSeq = useRef(0);
  const liveEmail = String(formData.email || '').trim().toLowerCase();
  const livePhoneDigits = String(formData.phone || '').replace(/\D/g, '');
  const liveEligibleInput = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(liveEmail) && livePhoneDigits.length >= 11;

  const quoteInputKey = JSON.stringify([liveEmail, formData.phone, formData.governorate, cartItems, customerChoiceGiftSelections, offerGiftSelections, appliedPromo?.code, pathname, subscriptionRevision, activeRecovery?.token || ""]);
  const currentLiveQuote = liveQuote?.inputKey === quoteInputKey ? liveQuote.quote : null;
  useEffect(() => {
    const seq = ++liveQuoteSeq.current;
    // لو الكود اللي اتطبّق رجع معاه حساب جاهز لنفس المدخلات الحالية، بنعرضه
    // على طول بدل نداء /api/checkout-quote تاني بنفس البيانات. النداء بيرجع
    // يتعمل عادي أول ما أي حاجة تتغير، والتسعير النهائي عند التأكيد زي ما هو.
    const promoPreviewFingerprint = appliedPromo?.code
      ? buildPromoQuoteFingerprint({
        code: appliedPromo.code,
        cartItems,
        customerEmail: liveEmail,
        customerPhone: formData.phone,
        governorate: formData.governorate,
        customerChoiceGiftSelections,
        offerGiftSelections,
      })
      : "";
    const reusablePromoQuote = promoPreviewFingerprint
      && promoQuotePreview?.fingerprint === promoPreviewFingerprint
      && promoQuotePreview.quote
      ? promoQuotePreview.quote
      : null;
    if (reusablePromoQuote) {
      setLiveQuote({ inputKey: quoteInputKey, quote: reusablePromoQuote, quoteToken: "" });
      return undefined;
    }
    setLiveQuote(null);
    if (!liveEligibleInput || cartItems.length === 0) return undefined;
    const timer = setTimeout(async () => {
      try {
        const res = await fetchWithTimeout("/api/checkout-quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: activeOrderId,
            cartItems,
            offerGiftSelections,
            customerChoiceGiftSelections: customerChoiceGiftSelections.map((selection) => ({
              selectionId: selection.selectionId,
              id: selection.id,
              productId: selection.productId,
              handle: selection.handle,
              productHandle: selection.productHandle,
              selectedColor: selection.selectedColor,
              selectedSize: selection.selectedSize,
              image: selection.image,
            })),
            promoCode: appliedPromo?.code || "",
            customerEmail: liveEmail,
            customerPhone: formData.phone,
            governorate: formData.governorate,
            recoveryToken: activeRecovery?.token || "",
          }),
        }, 10000, "");
        const data = await res.json();
        if (seq !== liveQuoteSeq.current) return; // نتيجة قديمة
        if (res.ok && data?.success && data.quote) {
          setLiveQuote({ inputKey: quoteInputKey, quote: data.quote, quoteToken: data.quoteToken || "" });
        }
      } catch (_) {
        // فشل صامت: العميل مايشوفش خطأ، والخصم هيتحسب عند التأكيد.
      }
    }, 300);
    return () => { clearTimeout(timer); ++liveQuoteSeq.current; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteInputKey, liveEligibleInput]);

  // ── تغيير المحافظة → quote جديد، ومن غير عرض سعر قديم في النص ──
  // السيرفر هو اللي بيحسب الشحن؛ طول ما الquote الجديد في الطريق بنعرض
  // «…» بدل رقم قديم، وبنقفل زر التأكيد لحد ما يوصل. الملاحظة تحت سطر
  // الشحن بتظهر بس لو السعر اتغيّر فعلاً (مش مع كل تغيير محافظة).
  const [requotingShipping, setRequotingShipping] = useState(false);
  const [shippingNoteVisible, setShippingNoteVisible] = useState(false);
  const lastQuotedShippingRef = useRef(null);
  const governorateChangeRef = useRef(null);
  const requoteFallbackRef = useRef(null);
  // from: المحافظة القديمة، previousShipping: الشحن اللي كان معروض للعميل
  // قبل التغيير (من quote السيرفر لو موجود، أو من إعدادات المتجر).
  const beginGovernorateRequote = (fromGovernorate = "", previousShipping = null) => {
    governorateChangeRef.current = mergePendingBaseline(governorateChangeRef.current, fromGovernorate, previousShipping);
    setShippingNoteVisible(false);
    setRequotingShipping(true);
    if (requoteFallbackRef.current) clearTimeout(requoteFallbackRef.current);
    // لو الquote ما رجعش (شبكة/خدمة)، منقفلش الصفحة على العميل للأبد.
    requoteFallbackRef.current = setTimeout(() => setRequotingShipping(false), 12000);
  };
  useEffect(() => () => {
    if (requoteFallbackRef.current) clearTimeout(requoteFallbackRef.current);
  }, []);
  useEffect(() => {
    if (!currentLiveQuote) return;
    const next = { governorate: formData.governorate || "", shipping: currentLiveQuote.shipping };
    const previousQuote = lastQuotedShippingRef.current;
    lastQuotedShippingRef.current = next;
    const pending = governorateChangeRef.current;
    if (!pending) return;
    governorateChangeRef.current = null;
    setRequotingShipping(false);
    if (requoteFallbackRef.current) {
      clearTimeout(requoteFallbackRef.current);
      requoteFallbackRef.current = null;
    }
    const previous = pickNoteBaseline({
      seenShipping: pending.previousShipping,
      fromGovernorate: pending.from,
      previousQuote,
    });
    setShippingNoteVisible(hasGovernorateShippingChange(previous, next));
  }, [currentLiveQuote]);

  const promoLineLabel = appliedPromo?.type === 'coupon_fixed'
    ? `قسيمة شراء: ${appliedPromo.code || ''}`
    : 'خصم الكود';
  const clientLines = Array.isArray(discountLines) ? discountLines : discountSource === 'promo' && Number(stackedFirstOrderAmount) > 0
    ? [
        { label: promoLineLabel, amount: Number(promoAmount) || 0 },
        { label: 'خصم الطلب الأول 🎉', amount: Number(stackedFirstOrderAmount) || 0 },
      ]
    : [{ label: discountLabel, amount: discount }];
  const liveDisplay = resolveLiveSubscriberDisplay({ liveQuote: currentLiveQuote, subtotal, discount, discountLabel, total: finalTotal, shipping, promoLabel: promoLineLabel, clientLines });
  const shownLines = liveDisplay.lines;
  const shownDiscount = liveDisplay.discount;
  const shownTotal = liveDisplay.total;
  const shownShipping = liveDisplay.shipping ?? shipping;
  const shownProductsAfter = Math.max(0, Number(subtotal || 0) - Number(shownDiscount || 0));
  // السعر المعروض للشحن والإجمالي: «…» طول ما الquote الجديد في الطريق.
  const shippingPending = requotingShipping && liveEligibleInput && cartItems.length > 0;
  const shippingText = shippingPending ? "…" : shownShipping === 0 ? "مجاناً" : `ج.م ${shownShipping}.00`;
  const totalText = shippingPending ? "…" : `ج.م ${shownTotal}.00`;
  const payLine = getPayLine(paymentMethod);
  const showShippingNote = shippingNoteVisible && !shippingPending;
  
  // 🔥 متغير لإيقاف رادار السلة المتروكة بمجرد ضغط زر الدفع
  const isOrderSubmittedRef = useRef(false);
  // A second submit while the first is still in flight must be a no-op.
  const submitGuard = useRef(createSubmitGuard()).current;

  // ============================================================
  // 🚀 رادار السلة المتروكة المطور (استراتيجية المستند الواحد)
  // ============================================================
    const lastSavedDraftRef = useRef("");
  const recoveryTokenRef = useRef("");
  const lastSavedCustomerRef = useRef(""); 

  // ── أول طلب: النتيجة تأتي جاهزة من السيرفر (live quote) بدل قراءة Customers من المتصفح ──
  // السيرفر يتحقق أصلاً بنفس المنطق (إيميل + تليفون) ويرجّع isFirstOrder في الـ quote.
  // القراءة المباشرة من المتصفح اتشالت لأن قراءة Customers العامة بتتقفل.
  useEffect(() => {
    if (!shippingSettings?.firstOrderEnabled) { setIsFirstOrder(false); return; }
    if (!liveEligibleInput) { setIsFirstOrder(false); return; }
    if (currentLiveQuote) setIsFirstOrder(Boolean(currentLiveQuote.isFirstOrder));
  }, [currentLiveQuote, liveEligibleInput, shippingSettings?.firstOrderEnabled, setIsFirstOrder]);

  useEffect(() => {
    // Legacy abandoned-cart writes target Orders and Customers. They must never
    // run for a canonical attempt. Separate server draft capture is follow-up.
    if (durableCheckout) return;
    const isValidEmail = formData.email && formData.email.includes('@') && formData.email.includes('.');
    const isValidPhone = formData.phone && formData.phone.length >= 11;
    const hasContactInfo = isValidEmail || isValidPhone;

    if (hasContactInfo && cartItems.length > 0) {
      const timeoutId = setTimeout(async () => {
        
        if (isOrderSubmittedRef.current) return;

                        const currentSnapshot = JSON.stringify({
          customer: {
            email: formData.email || '',
            phone: formData.phone || '',
            alternatePhone: formData.altPhone || '',
            firstName: formData.firstName || '',
            lastName: formData.lastName || '',
            address: formData.address || '',
            landmark: formData.landmark || '',
            city: formData.city || '',
            governorate: formData.governorate || '',
            postalCode: formData.postalCode || ''
          },

          items: orderLineItems,

          subtotal: Number(subtotal) || 0,
          discount: Number(discount) || 0,
          shipping: Number(shipping) || 0,
          total: Number(finalTotal) || 0,

          promo: appliedPromo ? {
            valid: Boolean(appliedPromo.valid),
            code: appliedPromo.code || '',
            type: appliedPromo.type || '',
            value: appliedPromo.value || 0,
            discountAmount: appliedPromo.discountAmount || 0,
            freeShipping: Boolean(appliedPromo.freeShipping)
          } : null,

          isFirstOrder: Boolean(isFirstOrder),
          firstOrderDiscount: Number(shippingSettings?.firstOrderDiscount) || 0
        });

        if (lastSavedDraftRef.current === currentSnapshot) return; 

        try {
          const orderRef = doc(getDb(), "Orders", activeOrderId);

          // 🔥 ربط الطلب بمعرّف المتصفح المجهول (wind_external_id، نفس القيمة
          // التي يرسلها fbTrack.js لـ Meta) — لأغراض WIND الداخلية فقط
          // (لا علاقة له بـ external_id المُرسَل لـ Meta، ولا يغيّر معناه ولا
          // قيمته هناك). إضافة حقل جديد فقط، لا تعديل على أي حقل موجود.
          let anonymousBrowserId;
          try {
            anonymousBrowserId = window.localStorage.getItem("wind_external_id") || null;
          } catch {
            anonymousBrowserId = null;
          }

          const draftData = {
            Name: activeOrderId,
            "Billing Name": `${formData.firstName} ${formData.lastName}`.trim() || 'عميل محتمل',
                        Email: formData.email ? formData.email.toLowerCase().trim() : '',
            Phone: formData.phone,
            "Alternate Phone": formData.altPhone || '',
            "Shipping Address1": `${formData.address} ${formData.landmark ? '- ' + formData.landmark : ''}`,
            "Shipping City": formData.city || "",
            "Shipping Province": formData.governorate || "",
            "Shipping Zip": formData.postalCode || '',
            Subtotal: subtotal,
            Shipping: shipping,
            Total: finalTotal,
            Currency: "EGP",
            "Financial Status": "abandoned",
            "Created at": getCairoTimestamp(),
            data_source: "WIND_Web",
            AnonymousBrowserId: anonymousBrowserId,
                        ...(recoveryTokenRef.current ? { recoveryToken: recoveryTokenRef.current } : {}),
            ...orderFinancialSnapshot,
            lineItems: orderLineItems
          };

          

          await setDoc(orderRef, draftData, { merge: true });

                    const cleanPhone = formData.phone.replace(/[^0-9]/g, '');
          const uniqueId = isValidEmail ? formData.email.toLowerCase().trim() : cleanPhone;

          const customerSnapshot = uniqueId ? JSON.stringify({
            id: uniqueId,
            firstName: formData.firstName || '',
            lastName: formData.lastName || '',
            email: formData.email ? formData.email.toLowerCase().trim() : '',
            phone: formData.phone || '',
            address: formData.address || '',
            city: formData.city || '',
            governorate: formData.governorate || ''
          }) : '';

          if (uniqueId && lastSavedCustomerRef.current !== customerSnapshot) {
            const customerRef = doc(getDb(), "Customers", uniqueId);

            await setDoc(customerRef, {
              "First Name": formData.firstName || "",
              "Last Name": formData.lastName || "",
              Email: formData.email ? formData.email.toLowerCase().trim() : "",
              Phone: formData.phone || "",
              AnonymousBrowserId: anonymousBrowserId,
              "Default Address Address1": formData.address || "",
              "Default Address City": formData.city || "",
              "Default Address Province": formData.governorate || "",
              data_source: "WIND_Web",
              segments: ["Abandoned_Checkout"],
              hasAbandoned: true,
              last_active: getCairoTimestamp()
            }, { merge: true });

            lastSavedCustomerRef.current = customerSnapshot;
          }

          lastSavedDraftRef.current = currentSnapshot;

        } catch (error) {
          console.error("Error saving abandoned cart:", error);
        }
      }, 5000); 

      return () => clearTimeout(timeoutId); 
    }
        }, [formData, cartItems, finalTotal, subtotal, discount, shipping, appliedPromo, isFirstOrder, shippingSettings, activeOrderId]);

  // ── حفظ لقطة السلة على السيرفر (لينك الاسترجاع بتوكن سري) ──────────
  // بنبعت توكن التسعير الموقّع اللي السيرفر نفسه أصدره، فاللقطة المحفوظة
  // بتحمل تسعير السيرفر مش أي بيانات من المتصفح. التوكن بيتخزن في مستند
  // الطلب عشان صفحة الأدمن تبني بيه لينك الاسترجاع.
  const lastRecoverySavedTokenRef = useRef("");
  // بيانات التواصل بتتبعت مع الحفظ عشان لينك الاسترجاع يفتح الشيك آوت معبّي.
  // مش بتدخل في التسعير: التسعير مصدره توكن الـ quote الموقّع بس.
  const recoveryContactKey = JSON.stringify([
    formData.firstName, formData.lastName, formData.email, formData.phone,
    formData.altPhone, formData.address, formData.landmark, formData.city,
    formData.governorate, formData.postalCode,
  ]);
  useEffect(() => {
    // المسار المؤجّل صار ينادي هذا الحفظ أيضًا: السيرفر يكتب اللقطة ومسودة
    // `Orders` المشتقة (WIND-A-…) معًا، فلا يحتاج الشيك آوت المؤجّل أي كتابة
    // من المتصفح على Orders.
    const ready = shouldSaveCartRecovery({
      activeRecovery,
      liveEligible: liveEligibleInput,
      cartCount: cartItems.length,
      submitted: isOrderSubmittedRef.current,
      hasQuoteToken: Boolean(currentLiveQuote && liveQuote?.quoteToken),
    });
    if (!ready) return;
    // إعادة الحفظ لو التسعير أو بيانات التواصل اتغيّرت (العنوان مثلاً
    // بيتكتب بعد الإيميل والموبايل، فلازم يتلحق في اللقطة). الحفظ متأخّر
    // 1.5 ثانية بعد آخر تغيير عشان الكتابة المتتالية ماتعملش حفظ لكل حرف.
    const saveKey = `${liveQuote.quoteToken}|${recoveryContactKey}`;
    if (lastRecoverySavedTokenRef.current === saveKey) return;

    const timer = setTimeout(async () => {
      if (lastRecoverySavedTokenRef.current === saveKey) return;
      lastRecoverySavedTokenRef.current = saveKey;
      try {
        const res = await fetch("/api/cart-recovery-save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: activeOrderId,
            quoteToken: liveQuote.quoteToken,
            contact: {
              firstName: formData.firstName,
              lastName: formData.lastName,
              email: formData.email,
              phone: formData.phone,
              altPhone: formData.altPhone,
              address: formData.address,
              landmark: formData.landmark,
              city: formData.city,
              governorate: formData.governorate,
              postalCode: formData.postalCode,
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.token) {
          recoveryTokenRef.current = data.token;
          // الواجهة القديمة فقط: التوكن يُضاف لمسودة الطلب نفسها كاحتياط لو
          // المسودة اتحفظت قبل ما يوصل. في المؤجّل السيرفر كتبه في مسودته
          // المشتقة، والكتابة هنا كانت ستُنشئ مستندًا تحت رقم المحاولة وتُفشل
          // إنشاء الطلب بـCHECKOUT_CONFLICT.
          if (!durableCheckout) {
            await setDoc(doc(getDb(), "Orders", activeOrderId), { recoveryToken: data.token }, { merge: true });
          }
        }
      } catch (_) {
        // فشل صامت: الاسترجاع ميزة إضافية ومش لازم يأثر على الشيك آوت.
      }
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLiveQuote, liveEligibleInput, cartItems.length, durableCheckout, activeOrderId, activeRecovery, recoveryContactKey]);

  const formRef = useRef(null);
  const validate = () => {
    const { errors: tempErrors, first } = getCheckoutFieldErrors(formData);
    setErrors(tempErrors);
    if (first) {
      // أول حقل ناقص: تمرير ناعم وتركيز، والرسالة تحت الحقل نفسه.
      focusCheckoutField(formRef.current, first);
      return false;
    }
    return true;
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    if (name === 'city') {
      // أول حرف بيكتبه العميل: النص بقى نصه هو، والتنبيه يختفي.
      setCityFromPick(false);
      setCityClearedNote(false);
    }
    let next = { ...formData, [name]: value };
    if (name === 'governorate') {
      const cleared = cityAfterGovernorateChange({
        city: formData.city,
        cityFromPick,
        changed: governorateReallyChanged(formData.governorate, value),
      });
      next = { ...next, city: cleared.city };
      setCityFromPick(cleared.cityFromPick);
      setCityClearedNote(cleared.showNote);
    }
    setFormData(next);
    if (errors[name]) setErrors({ ...errors, [name]: false });
    // 🔥 تحديث فوري لسعر الشحن حسب المحافظة — نفس event handler، React بيعمل batch للـ state updates مع بعض
    if (name === 'governorate') {
      if (governorateReallyChanged(formData.governorate, value)) {
        beginGovernorateRequote(formData.governorate, shownShipping);
      }
      setSelectedGovernorate(value);
    }
  };

  const submitDurableAttempt = async (payload) => {
    // Save BEFORE sending. Lost responses and refresh reuse the exact signed request.
    // Never silently replace this request with newly calculated first-order eligibility.
    const saved = { ...payload, durable: true };
    sessionStorage.setItem("wind_durable_request_v1", JSON.stringify(saved));
    localStorage.setItem("pendingOrder", JSON.stringify(saved));
    sessionStorage.setItem(CHECKOUT_PROMO_KEY, appliedPromo?.code || "");
    const response = await fetchWithTimeout("/api/checkout-attempt", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(saved),
    }, 25000, "تعذر تأكيد حالة الطلب. أعد المحاولة بنفس الرقم، ولا تكرر الدفع قبل التحقق.");
    const result = await response.json();
    if (!response.ok || !result.success) {
      // This response guarantees no existing attempt and no payment setup. A new
      // quote under the SAME order ID is safe; network errors never clear it.
      if (result.code === "INVALID_CHECKOUT_QUOTE") sessionStorage.removeItem("wind_durable_request_v1");
      throw new Error(result.error || "تعذر تأكيد الطلب. أعد المحاولة بنفس الرقم.");
    }
    if (Number.isSafeInteger(result.orderNumber) && result.orderNumber >= 1001) {
      const receipt = { ...saved, orderNumber: result.orderNumber };
      sessionStorage.setItem("wind_durable_request_v1", JSON.stringify(receipt));
      localStorage.setItem("pendingOrder", JSON.stringify(receipt));
    }
    if (result.status === "pending_payment" && result.iframeData) {
      setIframeData(result.iframeData); setLoading(false);
    } else if (["confirmed", "paid"].includes(result.status)) {
      // السيرفر أكّد الطلب في هذا الرد نفسه: نحفظ الحالة مع الإيصال ليُرسم
      // فورًا في صفحة الشكر بلا انتظار فحص إضافي (البطاقة لا تصل هنا مؤكَّدة).
      const confirmedReceipt = {
        ...saved,
        ...(Number.isSafeInteger(result.orderNumber) && result.orderNumber >= 1001 ? { orderNumber: result.orderNumber } : {}),
        status: result.status,
        confirmedByServer: true,
      };
      sessionStorage.setItem("wind_durable_request_v1", JSON.stringify(confirmedReceipt));
      localStorage.setItem("pendingOrder", JSON.stringify(confirmedReceipt));
      router.push(`/thank-you?orderId=${payload.orderId}`);
    } else {
      throw new Error("الطلب محفوظ وقيد التحقق. لا تبدأ دفعاً جديداً.");
    }
  };

  const handleSubmitInner = async (e) => {
    e.preventDefault();
    if (durableCheckout) {
      setSubmitError("");
      setPaymentFailed(false);
      try {
        if (activeOrderId === "STORAGE_UNAVAILABLE") throw new Error("تعذر حفظ رقم الطلب في المتصفح. اسمح بالتخزين ثم أعد المحاولة.");
        const saved = sessionStorage.getItem("wind_durable_request_v1");
        if (saved) {
          const original = JSON.parse(saved);
          if (original.orderId !== activeOrderId) throw new Error("يوجد طلب محفوظ برقم مختلف. تحقق من حالته قبل طلب جديد.");
          if (shouldReplaySavedRequest(original)) { setLoading(true); await submitDurableAttempt(original); return; }
        }
      } catch (error) { setSubmitError(error.message); setLoading(false); return; }
    }
    if (!validate()) return;

    // إعادة تسعير السلة من Firestore على السيرفر قبل حفظ أي طلب أو بدء الدفع.
    // لا نعتمد على السعر أو الخصم أو أهلية الطلب الأول القادمة من المتصفح.
    setLoading(true);
    let quote;
    let quoteToken;
    try {
      const quoteResponse = await fetchWithTimeout("/api/checkout-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: activeOrderId,
          cartItems,
          offerGiftSelections,
          customerChoiceGiftSelections: customerChoiceGiftSelections.map((selection) => ({
            selectionId: selection.selectionId,
            id: selection.id,
            productId: selection.productId,
            handle: selection.handle,
            productHandle: selection.productHandle,
            selectedColor: selection.selectedColor,
            selectedSize: selection.selectedSize,
            image: selection.image,
          })),
          promoCode: appliedPromo?.code || "",
          customerEmail: formData.email,
          customerPhone: formData.phone,
          governorate: formData.governorate,
          recoveryToken: activeRecovery?.token || "",
        }),
      }, 20000, "تأكيد الأسعار أخد وقت أطول من المعتاد. تأكد من الإنترنت وحاول تاني. سلتك محفوظة.");
      const quoteData = await quoteResponse.json();
      if (!quoteResponse.ok || !quoteData?.success || !quoteData?.quote) {
        throw new Error(quoteData?.message || "تعذر تأكيد أسعار السلة. راجع السلة وحاول مرة أخرى.");
      }
      quote = quoteData.quote;
      quoteToken = quoteData.quoteToken;
      if (!quoteToken) throw new Error("تعذر تأمين تسعير الطلب. حاول مرة أخرى.");

      // لا نبدأ الدفع إذا كان الإجمالي أو سعر/اختيار أي هدية فائزة مختلفاً عما راجعه العميل.
      const isCustomerChoiceGiftOfferApplied =
        quote.appliedOffer?.type === "buy_x_get_y_select_gift";
      const quotedCustomerChoiceGiftSelections = Array.isArray(quote.customerChoiceGiftSelections)
        ? quote.customerChoiceGiftSelections
        : [];
      const customerChoiceGiftQuoteChanged = isCustomerChoiceGiftOfferApplied && (
        quotedCustomerChoiceGiftSelections.length !== customerChoiceGiftSelections.length ||
        customerChoiceGiftSelections.some((selection) => {
          const trustedSelection = quotedCustomerChoiceGiftSelections.find(
            (item) => item.selectionId === selection.selectionId
          );
          const clientIdentifiers = [
            selection.id,
            selection.productId,
            selection.handle,
            selection.productHandle,
          ].filter(Boolean).map(String);
          const trustedIdentifiers = trustedSelection ? [
            trustedSelection.id,
            trustedSelection.productId,
            trustedSelection.handle,
            trustedSelection.productHandle,
            trustedSelection.requestedProductId,
          ].filter(Boolean).map(String) : [];
          const identityMatches = clientIdentifiers.some((identifier) =>
            trustedIdentifiers.includes(identifier)
          );
          return !trustedSelection ||
            !identityMatches ||
            String(trustedSelection.selectedColor || "") !== String(selection.selectedColor || "") ||
            String(trustedSelection.selectedSize || "") !== String(selection.selectedSize || "") ||
            (trustedSelection.image && selection.image && String(trustedSelection.image) !== String(selection.image)) ||
            Math.abs(Number(trustedSelection.price) - Number(selection.price)) > 0.01;
        })
      );
      // Compare the authoritative fresh quote with the complete price reviewed on screen.
      const quoteChanged =
        Math.abs(Number(quote.subtotal) - Number(subtotal)) > 0.01 ||
        Math.abs(Number(quote.discount) - Number(shownDiscount)) > 0.01 ||
        Math.abs(Number(quote.shipping) - Number(shownShipping)) > 0.01 ||
        Math.abs(Number(quote.total) - Number(shownTotal)) > 0.01 ||
        customerChoiceGiftQuoteChanged;

      if (quoteChanged) {
        setLiveQuote({ inputKey: quoteInputKey, quote });
        setSubmitError("تم تحديث سعر منتج أو عرض في سلتك. لم يتم إنشاء الطلب أو بدء الدفع. راجع السلة والإجمالي الجديد ثم حاول مرة أخرى.");
        setLoading(false);
        window.scrollTo(0, 0);
        return;
      }
    } catch (error) {
      setSubmitError(error.message || "تعذر تأكيد أسعار السلة حالياً.");
      setLoading(false);
      window.scrollTo(0, 0);
      return;
    }
    
    isOrderSubmittedRef.current = true;

    if (durableCheckout) {
      try {
        await submitDurableAttempt({ orderId: activeOrderId, paymentMethod, formData, quoteToken,
          // معرّف المتصفح نفسه الذي ترسله باقي أحداث التتبع.
          visitorId: getOrCreateExternalId(),
          cartItems: quote.cartItems, lineItems: quote.lineItems, subtotal: quote.subtotal,
          discount: quote.discount, shipping: quote.shipping, total: quote.total });
      } catch (error) { setSubmitError(error.message); setLoading(false); }
      return;
    }
    const orderId = activeOrderId;

    const pendingOrder = {
      orderId,
      formData,
      cartItems: quote.cartItems,
      lineItems: quote.lineItems,
      total: quote.total,
      amount: quote.total,
      subtotal: quote.subtotal,
      discount: quote.discount,
      shipping: quote.shipping,
      appliedPromo: quote.appliedPromo,
      discountSource: quote.discountSource,
      appliedOffer: quote.appliedOffer,
      customerEmail: formData.email,
      phone: formData.phone,
      paymentMethod: "card",
      quoteToken,
    };

    const trustedFinancialSnapshot = {
      "Original Subtotal": quote.originalSubtotal,
      "Product Discount Total": quote.productDiscountTotal,
      "Discount Amount": quote.discount,
      "Discount Type": quote.discount > 0
        ? (quote.discountSource === "promo" ? (quote.appliedPromo?.type || "promo") : quote.discountSource)
        : (quote.appliedPromo?.freeShipping ? "free_shipping" : ""),
      "Discount Label": Array.isArray(quote.discountLines) ? quote.discountLines.map(line => line.label).join(" + ") : quote.discountSource === "offer"
        ? `عرض: ${quote.appliedOffer?.name || ""}`.trim()
        : quote.discountSource === "promo"
          ? ((quote.appliedPromo?.type === "coupon_fixed" ? `قسيمة شراء ${quote.appliedPromo?.code || ""}`.trim() : `كود الخصم ${quote.appliedPromo?.code || ""}`.trim())
              + (quote.stackedDiscount ? ` + ${quote.stackedDiscount.label}` : ""))
          : quote.discountSource === "first_order"
            ? "خصم الطلب الأول"
            : quote.discountSource === "subscriber"
              ? (quote.subscriberDiscount?.name || "خصم المشتركين")
            : quote.appliedPromo?.freeShipping
              ? "شحن مجاني"
              : "",
      "Discount Percent": quote.discountSource === "promo" && quote.appliedPromo?.type === "percent"
        ? Number(quote.appliedPromo.value) || 0
        : quote.discountSource === "first_order"
          ? Number(quote.firstOrderDiscount) || 0
          : quote.discountSource === "subscriber" && quote.subscriberDiscount?.type === "percent"
            ? Number(quote.subscriberDiscount.value) || 0
            : 0,
      "Discount Breakdown": quote.discountLines || [],
      "Code Discount Amount": Number(quote.promoDiscountAmount) || 0,
      "Auto Discount Type": quote.stackedDiscount?.source || "",
      "Auto Discount Amount": quote.stackedDiscount ? Number(quote.stackedDiscount.amount) || 0 : 0,
      "Free Shipping Applied": Boolean(quote.freeShipping),
      "Discount Code": quote.appliedPromo?.code || "",
      "Offer Id": quote.appliedOffer?.id || "",
      "Offer Name": quote.appliedOffer?.name || "",
    };

    try {
      // 🧪 وضع التجربة: قبل أي كتابة نسأل السيرفر لو الهوية دي جوه نافذة
      // التجربة. أي فشل أو تعطّل = طلب عادي (false)، عشان وضع التجربة ما
      // يوقفش البيع لو المستند أو القراءة وقعت. البطاقة مستثناة تمامًا:
      // مسار الدفع ما بيتلمسش.
      let isTest = false;
      if (paymentMethod !== 'card') {
        try {
          const testRes = await fetchWithTimeout('/api/test-mode/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: formData.phone, email: formData.email }),
          }, 4000);
          if (testRes.ok) {
            const testData = await testRes.json().catch(() => ({}));
            isTest = testData?.test === true;
          }
        } catch (_) {
          isTest = false;
        }
      }

      const orderData = {
        Name: orderId,
                Email: formData.email ? formData.email.toLowerCase() : '',
        Phone: formData.phone,
        "Alternate Phone": formData.altPhone || '',
        "Billing Name": `${formData.firstName} ${formData.lastName}`,
        "Shipping Address1": `${formData.address} ${formData.landmark ? '- ' + formData.landmark : ''}`,
        "Shipping City": formData.city,
        "Shipping Province": formData.governorate,
        "Shipping Phone": formData.phone,
        "Shipping Zip": formData.postalCode || '',
        Subtotal: quote.subtotal,
        Shipping: quote.shipping,
        Total: quote.total,
        Currency: "EGP",
        "Financial Status": paymentMethod === 'card' ? "pending_payment" : "pending",
        "Payment Method": paymentMethod,
        "Checkout Quote Token": quoteToken,
        "Created at": getCairoTimestamp(),
        data_source: "WIND_Web",
        ...(isTest ? { isTest: true } : {}),
                ...trustedFinancialSnapshot,
        lineItems: quote.lineItems
      };


      try {
        await setDoc(doc(getDb(), "Orders", orderId), orderData, { merge: true });

        if (paymentMethod !== 'card' && !isTest) {
          const orderCountKey = `counted_${orderId}`;
          const isAlreadyCounted = sessionStorage.getItem(orderCountKey);

          if (!isAlreadyCounted) {
            const sRef = doc(getDb(), "settings", "siteSettings");
            await updateDoc(sRef, {
              "counters.orders": increment(1),
              "counters.sales": increment(Number(quote.total))
            });
            sessionStorage.setItem(orderCountKey, "true");
          }
        }

      } catch (error) {
        const errorMessage = handleFirebaseError(error, 'creating order');
        setSubmitError(errorMessage);
        setLoading(false);
        return;
      }

      if (paymentMethod !== 'card' && !isTest) {
        const cleanPhone = formData.phone.replace(/[^0-9]/g, '');
        const customerId = formData.email ? formData.email.toLowerCase().trim() : cleanPhone;
        // تحديث ملف العميل بدون قراءة (قراءة Customers مقفولة بالقواعد).
        // فشل التحديث لا يوقف الطلب — الأوردر اتحفظ بالفعل فوق.
        await applyCodCustomerProfileUpdate(
          { customerId, phone: formData.phone, city: formData.city, governorate: formData.governorate, total: quote.total },
          { db: getDb(), doc, setDoc, increment, now: getCairoTimestamp }
        );
      }

      if (paymentMethod === 'card') {
        localStorage.setItem('pendingOrder', JSON.stringify(pendingOrder));

        const res = await fetchWithTimeout('/api/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentMethod: 'card',
            orderId,
            amount: quote.total.toFixed(2),
            quoteToken,
            cartItems: quote.cartItems,
            promoCode: appliedPromo?.code || "",
            governorate: formData.governorate,
            customerName: `${formData.firstName} ${formData.lastName}`,
            customerEmail: formData.email,
            phone: formData.phone,
            formData,
          }),
        }, 25000);

        const data = await res.json();
        if (!res.ok || !data.iframeData) throw new Error(data.error || 'حدث خطأ');

        localStorage.setItem('pendingOrder', JSON.stringify({
          orderId,
          amount: quote.total.toFixed(2),
          customerName: `${formData.firstName} ${formData.lastName}`,
          customerEmail: formData.email,
          phone: formData.phone,
          formData,
          cartItems: quote.cartItems,
          lineItems: quote.lineItems,
          subtotal: quote.subtotal,
          discount: quote.discount,
          shipping: quote.shipping,
          total: quote.total,
          appliedPromo: quote.appliedPromo,
          discountSource: quote.discountSource,
          appliedOffer: quote.appliedOffer,
          paymentMethod: "card",
          quoteToken,
        }));

        setIframeData(data.iframeData);
        setLoading(false);

      } else {
        const res = await fetchWithTimeout('/api/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentMethod,
            orderId,
            formData,
            cartItems: quote.cartItems,
            subtotal: quote.subtotal,
            discount: quote.discount,
            shipping: quote.shipping,
            total: quote.total,
            promoCode: appliedPromo?.code || "",
            quoteToken,
            appliedPromo: quote.appliedPromo,
            governorate: formData.governorate,
          }),
        }, 25000, "الاتصال بطيء وقت تأكيد الطلب. حاول تاني، ومش هيتكرر الطلب لأن رقمه ثابت.");

        if (!res.ok) throw new Error('حدث خطأ في إنشاء الطلب');
        // رقم الطلب المعروض اللي رجع من السيرفر (1851…). للعرض بس: مش
        // داخل في الدفع ولا في التتبع ولا في الإيميلات.
        const created = await res.json().catch(() => ({}));
        const createdNumber = Number(created?.data?.orderNumber);

        // 🔥 لازم نحفظ بيانات السلة هنا (snapshot) قبل clearCart()
        // وإلا cartItems تصبح فاضية أو جزئية وقت إرسال Purchase بسبب إعادة الرندر بعد await
        // 🔥 لا Fallback لـ title في content_ids — title لا يطابق أي شيء في
        // Catalog أبداً. ونستخدم getCatalogId (نفس مصدر الكتالوج) بدل
        // الـ handle الخام، لأنه لازم يطابق g:id الخاص باللون الفعلي
        // المشترى، وليس فقط أول لون بالصدفة.
        // Use the server-quoted per-unit lines so zero-value units stay at zero in analytics.
        const purchaseLineItems = Array.isArray(quote.lineItems) ? quote.lineItems : [];
        const purchaseContentIds = purchaseLineItems
          .filter((item) => item.productHandle || item.productId)
          .map((item) => getCatalogId(item.productHandle || item.productId, item.selectedColor));
        const purchaseContents = purchaseLineItems
          .filter((item) => item.productHandle || item.productId)
          .map((item) => ({
            id: getCatalogId(item.productHandle || item.productId, item.selectedColor),
            quantity: Number(item.quantity) || 1,
            item_price: Number(item.price) || 0,
          }));
        const purchaseNumItems = purchaseLineItems.reduce(
          (sum, item) => sum + (Number(item.quantity) || 1),
          0
        );
        const purchaseCartSnapshot = purchaseLineItems.map((item) => ({
          id: item.productHandle || item.productId || item.productTitle,
          title: item.productTitle || item.name,
          price: Number(item.price) || 0,
          qty: Number(item.quantity) || 1,
        }));

        localStorage.removeItem('pendingOrder');

        // Promo-code usage is counted server-side in /api/create-order
        // (recordLegacyPromoUsage, once per order) — counting it here too
        // would double-increment usedCount.

        clearCart();
        setLoading(false);
        // نفس العلامة اللي صفحة الشكر بتفحصها (`purchase_sent_<orderId>`):
        // المسار القديم أطلق البكسل هنا بالفعل، فصفحة الشكر ما تطلقش نسخة
        // تانية لنفس الطلب. الطلب التجريبي ما بيعلمش، وما بيبعتش أصلًا.
        if (!isTest) sessionStorage.setItem(`purchase_sent_${orderId}`, "1");
        // Purchase من المتصفح: البكسل وحده، بنفس event_id اللي مهمة الـoutbox
        // بتبعت بيه الحدث السيرفري. الجزء السيرفري اتشال من هنا: كان بيدي
        // نسخة CAPI تانية لنفس الطلب، وميتا ما بتدمجش سيرفر مع سيرفر.
        // fbPixel متزامنة، فالبكسل بيطلع قبل router.push اللي تحت — fbTrack
        // كانت بتأجّل الإطلاق لعدة await فكان ممكن يضيع مع التنقل.
        if (!isTest) fbPixel("Purchase", {
          value: quote.total,
          currency: "EGP",
          content_ids: purchaseContentIds,
          content_type: "product",
          contents: purchaseContents,
          num_items: purchaseNumItems,
          order_id: orderId,
          ...buildCheckoutMetaUserData(formData),
        }, `Purchase-${orderId}`);
        // TikTok — مستقل تمامًا عن fbTrack أعلاه. event_id الخاص بـ TikTok
        // يُبنى داخل ttTrack.js نفسها من order_id (وليس من event_id الممرَّر
        // هنا، الذي يُتجاهَل عمداً لأنه خاص بـ Meta فقط).
        if (!isTest) ttTrack("CompletePayment", {
          value: quote.total,
          currency: "EGP",
          content_ids: purchaseContentIds,
          num_items: purchaseNumItems,
          order_id: orderId,
          ...buildTtUserData(formData),
        });
        if (!isTest) gaPurchase(orderId, purchaseCartSnapshot, quote.total);
        // Display-only copy for the thank-you page (cash / InstaPay have no saved receipt).
        // Not used for tracking, emails or payment checks.
        try {
          sessionStorage.setItem("wind_order_display_v1", JSON.stringify({
            orderId,
            ...(Number.isSafeInteger(createdNumber) && createdNumber >= 1001
              ? { orderNumber: createdNumber }
              : {}),
            paymentMethod, customerEmail: formData.email,
            formData: { firstName: formData.firstName, lastName: formData.lastName, address: formData.address, city: formData.city, governorate: formData.governorate, phone: formData.phone },
            lineItems: Array.isArray(quote.lineItems) ? quote.lineItems.map(i => ({ productTitle: i.productTitle || i.name, price: i.price, quantity: i.quantity, selectedSize: i.selectedSize, selectedColor: i.selectedColor, image: i.image })) : [],
            subtotal: quote.subtotal, discount: quote.discount, shipping: quote.shipping, total: quote.total,
          }));
        } catch (_) { /* display only */ }
router.push(`/thank-you?orderId=${orderId}`);
      }

    } catch (err) {
      alert(err.message);
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    return submitGuard.run(() => handleSubmitInner(e));
  };

  const handleFormKeyDown = (e) => {
    if (e.key !== "Enter") return;
    const action = resolveCheckoutEnterAction({
      tagName: e.target.tagName,
      type: e.target.type,
      name: e.target.name,
    });
    if (action.kind === "none") return;
    e.preventDefault();
    if (action.kind === "promo") {
      if (!promoLoading) applyPromoCode(discountCode, formData.email, formData.phone);
      return;
    }
    if (action.kind === "blur") {
      e.target.blur();
      return;
    }
    const nextEl = e.currentTarget.elements.namedItem(action.next);
    if (nextEl && typeof nextEl.focus === "function") nextEl.focus();
  };


  const inputClass = (field) =>
    `w-full px-4 py-3 border rounded-lg outline-none transition-all text-sm bg-white placeholder-gray-400 text-gray-800
     focus:ring-2 focus:ring-gray-300 focus:border-gray-400
     ${errors[field] ? 'border-red-400 bg-red-50/40' : 'border-gray-300 hover:border-gray-400'}`;

  return (
    <div className="min-h-screen bg-white text-gray-800" dir="rtl">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;900&display=swap');
        * { font-family:var(--font-store),system-ui,sans-serif; }

        .section-label {
          font-size: 15px;
          font-weight:700;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: #374151;
          margin-bottom: 14px;
        }

        .pay-opt { transition: outline-color 0.18s, border-color 0.18s, background 0.18s; outline: 2px solid transparent; outline-offset: -1px; }
        .pay-opt:hover, .pay-opt:focus-within { outline-color: #2563eb; }
        .pay-opt.active { border-color: #2563eb !important; background: #eff6ff; }

        @keyframes slideDown {
          from { opacity: 0; transform: translateY(-6px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .slide-down { animation: slideDown 0.22s ease forwards; }

        .promo-success { color: #059669; font-size:12px; margin-top: 5px; font-weight: 600; }

        .pay-btn {
          background: #2563eb;
          color: #ffffff;
          position: relative;
        }
        .pay-btn:hover { background: #1d4ed8; }
        .pay-btn:active { transform: scale(0.997); }

        select { appearance: none; }
        select option { background: white; }

        /* ── تأثير التركيز/الوقوف بالأزرق الموحّد — حد واحد فقط بحواف دائرية، بدون تكرار ── */
        .interactive-box {
          transition: outline-color 0.18s, border-color 0.18s;
          outline: 2px solid transparent;
          outline-offset: -1px;
        }
        .interactive-box:hover,
        .interactive-box:focus-within {
          outline-color: #2563eb;
        }
        /* الحقول الداخلية لا تأخذ حد خاص بها، فقط الصندوق الأب المستدير */
        .interactive-box input:focus,
        .interactive-box select:focus,
        .interactive-box textarea:focus {
          outline: none !important;
          box-shadow: none !important;
        }

        /* عناصر لها حواف مستديرة خاصة بها (حقل الكود، زر تطبيق، الأزرار) */
        .rounded-focus:focus,
        .rounded-focus:focus-visible {
          outline: 2px solid #2563eb !important;
          outline-offset: 1px;
          box-shadow: none !important;
        }

        .policy-link { color: #2563eb; }
        .policy-link:hover { color: #1d4ed8; }
      `}</style>

      {iframeData && (
        <KashierIframeModal
          iframeData={iframeData}
          onClose={() => setIframeData(null)}
        />
      )}

      {/* HEADER */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-20">
        <div className="max-w-[1080px] mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="text-2xl font-bold text-gray-900 tracking-tight">
            WIND <span className="font-bold text-gray-900">Shopping</span>
          </Link>
          <div className="hidden md:flex items-center gap-2 text-xs text-gray-400 font-medium select-none">
            <span className="text-gray-900 font-semibold">السلة</span>
            <span className="mx-1 opacity-40">›</span>
            <span className="text-gray-900 font-semibold">معلومات</span>
            <span className="mx-1 opacity-40">›</span>
            <span>الشحن</span>
            <span className="mx-1 opacity-40">›</span>
            <span>الدفع</span>
          </div>
          <div className="flex items-center gap-2 text-gray-500 text-sm font-semibold">
            <ShoppingBag size={20} className="text-blue-600" />
            <span>دفع آمن</span>
          </div>
        </div>
      </header>

      {/* MOBILE: Order Summary Toggle */}
      <div
        className="lg:hidden bg-gray-50 border-b border-gray-200 px-5 py-4 cursor-pointer"
        onClick={() => setSummaryOpen(!summaryOpen)}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: '#2563eb' }}>
            <ShoppingBag size={16} style={{ color: '#2563eb' }} />
            <span>{summaryOpen ? 'إخفاء تفاصيل الطلب' : 'عرض تفاصيل الطلب'}</span>
            <ChevronDown size={15} className={`transition-transform ${summaryOpen ? 'rotate-180' : ''}`} style={{ color: '#2563eb' }} />
          </div>
          <div className="text-left">
            <span className="block text-[12px] text-gray-500 font-medium">سعر المنتجات</span>
            <span className="font-bold text-xl text-gray-900">ج.م {shownProductsAfter}.00</span>
          </div>
        </div>

        {summaryOpen && (
          <div className="mt-4 pb-2 slide-down space-y-3" onClick={e => e.stopPropagation()}>
            {checkoutDisplayRows.map((item, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <div className="relative w-12 h-12 bg-gray-100 rounded-lg overflow-visible shrink-0">
                  <img src={item.image || item.images?.[0] || 'https://placehold.co/100'} alt={item.title} className="w-full h-full object-cover rounded-lg border border-gray-200" />
                  <span className="absolute -top-2 -right-2 bg-gray-900 text-white text-[12px] min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-sm font-bold shadow">{item.qty}</span>
                </div>
                <div className="flex-1">
                  <p className="text-sm font-semibold text-gray-800 leading-tight">{item.title}</p>
                  {item.isOfferBenefit ? (
                    <p className="text-[12px] font-semibold text-emerald-700 mt-1">{item.isFreeOfferBenefit ? "هدية مجانية من العرض" : "خصم العرض"}</p>
                  ) : item.isCustomerChoiceGiftSelection ? (
                    <p className="text-[12px] font-semibold text-gray-500 mt-1">اختيار ضمن العرض</p>
                  ) : null}
                  <p className="text-xs text-gray-400">
                    {[item.selectedSize, item.selectedColor].filter(Boolean).join(' / ')}
                  </p>
                </div>
                <span className="text-sm font-bold text-gray-800">{item.isOfferBenefit && <span className="text-xs text-gray-400 line-through ml-1">ج.م {item.originalOfferPrice}.00</span>}ج.م {item.price * item.qty}.00</span>
              </div>
            ))}

            <div className="pt-2 pb-1">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Tag size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text" placeholder="كود الخصم"
                    value={discountCode} onChange={e => setDiscountCode(e.target.value)}
                    className="rounded-focus w-full pr-8 pl-3 py-3.5 border border-gray-200 rounded-lg text-sm outline-none placeholder-gray-400 bg-gray-100 uppercase transition"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => applyPromoCode(discountCode, formData.email, formData.phone)} disabled={promoLoading}
                  className="rounded-focus bg-gray-50 text-gray-800 border border-gray-200 px-4 py-3.5 rounded-lg font-bold text-xs hover:bg-gray-100 transition-colors"
                >
                  تطبيق
                </button>
              </div>
              {discountError && <p className="text-red-500 text-[12px] mt-1.5 pr-1">{discountError}</p>}
              {appliedPromo && <p className="promo-success pr-1">✓ {appliedPromo.message || ("تم تطبيق كود: " + appliedPromo.code)} <button onClick={removePromoCode} className="mr-2 text-red-400 hover:text-red-600 font-bold">✕</button></p>}

            </div>

            <div className="border-t border-gray-100 pt-3 space-y-1.5 text-base">
              {shownDiscount > 0 && <div className="flex justify-between text-gray-500"><span>قيمة المنتجات قبل الخصم</span><span className="text-gray-800 font-medium">ج.م {subtotal}.00</span></div>}
              {shownDiscount > 0 && shownLines.filter((l) => Number(l.amount) > 0).map((l, idx) => (
                <div key={idx} className="flex justify-between text-emerald-600">
                  <span>{l.label}</span>
                  <span className="font-bold">- ج.م {l.amount}.00</span>
                </div>
              ))}
              <div className="flex justify-between text-gray-700 font-semibold"><span>سعر المنتجات</span><span>ج.م {shownProductsAfter}.00</span></div>
              <div className="flex justify-between text-red-700 font-semibold text-sm"><span>تكلفة الشحن</span><span>{shippingText}</span></div>
              <div className="flex justify-between font-bold text-lg pt-2 border-t border-gray-100">
                <span>الإجمالي</span>
                <span>{totalText}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="max-w-[1080px] mx-auto flex flex-col lg:flex-row lg:gap-0">

        {/* LEFT COLUMN — Form */}
        <div className="w-full lg:w-[58%] px-5 py-8 lg:px-10 lg:py-10 order-2 lg:order-1">
          <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleFormKeyDown}>

            {/* SECTION: Contact */}
            <div className="mb-8">
              <p className="section-label">التواصل</p>
              <div className={`interactive-box bg-white border border-gray-200 rounded-xl overflow-hidden${errors.email ? " !border-red-400" : ""}`}>
                <div className="px-4 py-1">
                  <InputField>
                    <input
                      type="email" name="email" autoComplete="email"
                      enterKeyHint="next"
                      placeholder="البريد الإلكتروني"
                      value={formData.email} onChange={handleInputChange}
                      className="w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                      style={{ border: 'none', boxShadow: 'none' }}
                    />
                  </InputField>
                </div>
              </div>
              <FieldError message={errors.email ? CHECKOUT_FIELD_MESSAGES.email : ""} />
              <label className="flex items-center gap-2 cursor-pointer mt-3 pr-1">
                <input type="checkbox" className="w-4 h-4 rounded accent-blue-600" style={{ accentColor: '#2563eb' }} />
                <span className="text-xs text-gray-500">أرسل لي أحدث العروض والمنتجات الجديدة</span>
              </label>
            </div>

            {/* SECTION: Delivery */}
            <div className="mb-8">
              <p className="section-label">عنوان التوصيل</p>
              <div className="space-y-2">

                <div className="interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1 relative">
                  <select
                    className="w-full py-3 text-sm bg-transparent outline-none text-gray-800 border-0 appearance-none"
                    style={{ border:'none', boxShadow:'none' }}
                    defaultValue="EG"
                  >
                    <option value="EG">مصر</option>
                    <option value="SA">المملكة العربية السعودية</option>
                    <option value="AE">الإمارات العربية المتحدة</option>
                    <option value="KW">الكويت</option>
                    <option value="QA">قطر</option>
                    <option value="BH">البحرين</option>
                    <option value="OM">عُمان</option>
                    <option value="JO">الأردن</option>
                    <option value="LB">لبنان</option>
                    <option value="IQ">العراق</option>
                    <option value="LY">ليبيا</option>
                    <option value="TN">تونس</option>
                    <option value="MA">المغرب</option>
                    <option value="DZ">الجزائر</option>
                    <option value="SD">السودان</option>
                  </select>
                  <ChevronDown className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" size={14} />
                </div>

                <div className={`interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1${errors.firstName ? " !border-red-400" : ""}`}>
                  <input
                    type="text" name="firstName" autoComplete="given-name"
                    enterKeyHint="next"
                    placeholder="الاسم الأول"
                    value={formData.firstName} onChange={handleInputChange}
                    className={`w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0 ${errors.firstName ? 'placeholder-red-300' : ''}`}
                    style={{ border:'none', boxShadow:'none' }}
                  />
                </div>
                <FieldError message={errors.firstName ? CHECKOUT_FIELD_MESSAGES.firstName : ""} />

                <div className="interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1">
                  <input
                    type="text" name="lastName" autoComplete="family-name"
                    enterKeyHint="next"
                    placeholder="اسم العائلة (اختياري)"
                    value={formData.lastName} onChange={handleInputChange}
                    className="w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                    style={{ border:'none', boxShadow:'none' }}
                  />
                </div>

                <div className={`interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1${errors.address ? " !border-red-400" : ""}`}>
                  <input
                    type="text" name="address" autoComplete="address-line1"
                    enterKeyHint="next"
                    placeholder="العنوان بالتفصيل (الشارع، رقم المبنى)"
                    value={formData.address} onChange={handleInputChange}
                    className="w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                    style={{ border:'none', boxShadow:'none' }}
                  />
                </div>
                <FieldError message={errors.address ? CHECKOUT_FIELD_MESSAGES.address : ""} />

                <div className="interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1">
                  <input
                    type="text" name="landmark"
                    enterKeyHint="next"
                    placeholder="علامة مميزة للموقع (اختياري)"
                    value={formData.landmark} onChange={handleInputChange}
                    className="w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                    style={{ border:'none', boxShadow:'none' }}
                  />
                </div>

                <div className="relative" ref={areaSearch.containerRef}>
                  <div className={`relative interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1${errors.city && !areaSearch.panelProps.open ? " !border-red-400" : ""}`}>
                    <input
                      type="text" name="city"
                      enterKeyHint="next"
                      placeholder="المدينة أو المنطقة"
                      value={formData.city} onChange={handleInputChange}
                      {...areaSearch.inputProps}
                      className="w-full py-3 pl-10 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                      style={{ border:'none', boxShadow:'none' }}
                    />
                    <AreaConfirmButton {...areaSearch.confirmProps} />
                  </div>
                  <AreaSuggestions {...areaSearch.panelProps} inline selectedGovernorate={formData.governorate} />
                  <FieldError message={errors.city && !areaSearch.panelProps.open ? CHECKOUT_FIELD_MESSAGES.city : ""} />
                  {cityClearedNote && !errors.city && !formData.city ? (
                    <p role="status" data-testid="city-cleared-note" className="text-amber-700 bg-amber-50 border border-amber-200 rounded-lg text-xs mt-1 px-2 py-1 flex items-center gap-1">
                      <span aria-hidden="true">ℹ</span> {CITY_CLEARED_NOTE}
                    </p>
                  ) : null}
                </div>

                <div className="interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1 relative">
                  <select
                    name="governorate" value={formData.governorate} onChange={handleInputChange}
                    className="w-full py-3 text-sm bg-transparent outline-none text-gray-800 border-0 appearance-none"
                    style={{ border:'none', boxShadow:'none' }}
                  >
                    {governorates.map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                  <ChevronDown className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" size={14} />
                </div>

                <div className="interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1">
                  <input
                    type="text" name="postalCode" autoComplete="postal-code"
                    enterKeyHint="next"
                    placeholder="الرمز البريدي (اختياري)"
                    value={formData.postalCode} onChange={handleInputChange}
                    className="w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                    style={{ border:'none', boxShadow:'none' }}
                  />
                </div>

                <div className={`interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1 relative${errors.phone ? " !border-red-400" : ""}`}>
                  <input
                    type="tel" name="phone" autoComplete="tel"
                    enterKeyHint="next"
                    placeholder="رقم الهاتف"
                    value={formData.phone} onChange={handleInputChange}
                    className="w-full py-3 pl-8 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                    style={{ border:'none', boxShadow:'none' }}
                  />
                  <Info size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                </div>
                <FieldError message={errors.phone ? CHECKOUT_FIELD_MESSAGES.phone : ""} />

                {/* بادج خصم الطلب الأول — يظهر بمجرد التحقق */}
                {isFirstOrder && shippingSettings?.firstOrderEnabled && !appliedPromo && discountSource !== 'offer' && (
                  <div className="mt-2 flex items-center gap-2.5 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 animate-in fade-in slide-in-from-top-1 duration-300">
                    <span className="text-lg">🎉</span>
                    <div>
                      <p className="text-xs font-bold text-emerald-800">مبروك! خصم {shippingSettings.firstOrderDiscount}% على طلبك الأول</p>
                      <p className="text-[12px] text-emerald-600 mt-0.5">تم التطبيق تلقائياً — سيظهر في ملخص طلبك</p>
                    </div>
                  </div>
                )}

                <div className="interactive-box bg-white border border-gray-200 rounded-xl px-4 py-1">
                  <input
                    type="tel" name="altPhone"
                    enterKeyHint="done"
                    placeholder="رقم هاتف بديل (اختياري)"
                    value={formData.altPhone} onChange={handleInputChange}
                    className="w-full py-3 text-sm bg-transparent outline-none placeholder-gray-400 text-gray-800 border-0"
                    style={{ border:'none', boxShadow:'none' }}
                  />
                </div>
              </div>

              {submitError && (
                <p className="text-red-500 text-xs mt-2 pr-1 flex items-center gap-1"><span>⚠</span> {submitError}</p>
              )}
            </div>

            {/* SECTION: Shipping Method */}
            <div className="mb-8">
              <p className="section-label">طريقة الشحن</p>
              <div className="interactive-box bg-white border border-gray-300 rounded-xl px-4 py-3.5 flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <div className="w-4 h-4 rounded-full border-2 border-blue-600 flex items-center justify-center shrink-0">
                    <div className="w-2 h-2 rounded-full bg-blue-600"></div>
                  </div>
                  <div>
                    <p className="font-semibold text-sm text-gray-800">شحن قياسي</p>
                    <p className="text-xs text-gray-400">٢ - ٥ أيام عمل</p>
                  </div>
                </div>
                {shippingPending ? (
                  <span className="font-bold text-gray-400 text-sm">…</span>
                ) : shownShipping === 0 ? (
                  <span className="font-bold text-green-600 text-sm">مجاناً</span>
                ) : (
                  <span className="font-bold text-gray-800 text-sm">{`ج.م ${shownShipping}.00`}</span>
                )}
              </div>
              {showShippingNote && (
                <div className="shipping-note mt-2 flex items-start gap-2 bg-white border border-gray-200 rounded-lg px-3 py-2">
                  <Truck size={13} className="text-black shrink-0 mt-[2px]" />
                  <span className="text-[12px] leading-5 text-black">{SHIPPING_NOTE_TEXT}</span>
                </div>
              )}
            </div>

            {/* SECTION: Payment */}
            <div className="mb-8">
              <p className="section-label">طريقة الدفع</p>
              <p className="text-xs text-gray-400 mb-3">جميع المعاملات مشفرة وآمنة</p>
              {paymentFailed && (
                <div ref={paymentFailedRef} role="alert" className="flex items-start gap-3 mb-3 px-4 py-4 rounded-xl border border-red-200 bg-red-50">
                  <span aria-hidden="true" className="w-5 h-5 mt-0.5 shrink-0 rounded-full border-2 border-red-600 text-red-600 text-xs font-bold flex items-center justify-center">!</span>
                  <p className="text-sm leading-6 text-gray-800">{FAILED_PAYMENT_TEXT}</p>
                </div>
              )}

              <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">

                <label className={`pay-opt flex items-center gap-3 px-4 py-4 cursor-pointer ${paymentMethod === 'cod' ? 'active' : ''}`}>
                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${paymentMethod === 'cod' ? 'border-blue-600' : 'border-gray-300'}`}>
                    {paymentMethod === 'cod' && <div className="w-2 h-2 rounded-full bg-blue-600"></div>}
                  </div>
                  <input type="radio" checked={paymentMethod === 'cod'} onChange={() => setPaymentMethod('cod')} className="sr-only" style={{ accentColor: '#2563eb' }} />
                  <div>
                    <p className="font-semibold text-sm text-gray-800">الدفع عند الاستلام</p>
                    <p className="text-xs text-gray-400">ادفع كاش لدى استلام طلبك</p>
                  </div>
                </label>

                <label className={`pay-opt flex flex-col px-4 py-4 cursor-pointer relative !overflow-visible ${paymentMethod === 'card' ? 'active' : ''}`}>
                  <div className="flex items-center justify-between">
                   <div className="flex items-center gap-3">
                      <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${paymentMethod === 'card' ? 'border-blue-600' : 'border-gray-300'}`}>
                        {paymentMethod === 'card' && <div className="w-2 h-2 rounded-full bg-blue-600"></div>}
                      </div>
                      <input type="radio" checked={paymentMethod === 'card'} onChange={() => setPaymentMethod('card')} className="sr-only" style={{ accentColor: '#2563eb' }} />
                      <span className="font-semibold text-sm text-gray-800">كارت / محفظة إلكترونية</span>
                    </div>
{(() => {
  const paymentIcons = [
    { name: "Apple Pay", url: "https://media.windeg.com/site-media/icons8-apple-pay.svg" },
    { name: "Mastercard", url: "https://media.windeg.com/site-media/mastercard.svg" },
    { name: "Visa", url: "https://media.windeg.com/site-media/visa.svg" },
    { name: "Meeza", url: "https://media.windeg.com/site-media/Meeza.svg" },
    { name: "American Express", url: "https://media.windeg.com/site-media/amex-svgrepo-com.svg" },
  ];

  const maxVisible = 3;
  const visibleIcons = paymentIcons.slice(0, maxVisible);
  const hiddenIcons = paymentIcons.slice(maxVisible);

  return (
    <div className="flex items-center gap-2.5 mr-auto relative !overflow-visible" dir="ltr">
      
      {hiddenIcons.length > 0 && (
        <div className="relative !overflow-visible flex items-center justify-center w-8 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowAllIcons(!showAllIcons);
            }}
            className="rounded-focus w-8 h-4 bg-gray-50 border border-gray-300 rounded-sm flex items-center justify-center shadow-sm hover:bg-gray-100 cursor-pointer transition-all"
          >
            <span className="text-[12px] font-bold text-gray-600">+{hiddenIcons.length}</span>
          </button>

          {showAllIcons && (
            <>
              <div
                className="absolute z-[9999] slide-down bg-black/95 backdrop-blur-md rounded-lg p-2.5 shadow-2xl flex gap-2.5 border border-white/20"
                style={{ bottom: 'calc(100% + 10px)', left: '50%', transform: 'translateX(-50%)', width: 'max-content' }}
              >
                {hiddenIcons.map((icon, idx) => (
                  <div key={idx} className="w-11 h-7 bg-white rounded-sm flex items-center justify-center p-1 shadow-sm">
                    <img src={icon.url} alt={icon.name} className="w-full h-full object-contain scale-110" />
                  </div>
                ))}
              </div>
              <div
                className="absolute z-[9999] w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[6px] border-t-black/95"
                style={{ bottom: 'calc(100% + 4px)', left: '50%', transform: 'translateX(-50%)' }}
              />
            </>
          )}
        </div>
      )}

      {visibleIcons.map((icon, idx) => (
        <div 
          key={idx} 
          className="w-12 h-8 bg-white border border-gray-200 rounded-sm flex items-center justify-center shadow-sm"
        >
          <img 
            src={icon.url} 
            alt={icon.name} 
            className="w-[85%] h-[85%] object-contain scale-[1.18] transition-transform" 
          />
        </div>
      ))}

    </div>
  );
})()}
                  </div>
                  {paymentMethod === 'card' && (
                    <div className="mt-3 slide-down px-3 py-3 bg-gray-50 rounded-lg text-center text-xs text-gray-600 font-medium border border-gray-100 flex items-center justify-center gap-1.5">
                      <Lock size={11} className="text-gray-500" />
                      ستظهر بوابة الدفع الآمنة مباشرةً في نفس الصفحة
                    </div>
                  )}
                </label>

                <label className={`pay-opt flex flex-col px-4 py-4 cursor-pointer ${paymentMethod === 'instapay' ? 'active' : ''}`}>
                  <div className="flex items-center gap-3">
                    <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${paymentMethod === 'instapay' ? 'border-blue-600' : 'border-gray-300'}`}>
                      {paymentMethod === 'instapay' && <div className="w-2 h-2 rounded-full bg-blue-600"></div>}
                    </div>
                    <input type="radio" checked={paymentMethod === 'instapay'} onChange={() => setPaymentMethod('instapay')} className="sr-only" style={{ accentColor: '#2563eb' }} />
                    <div>
                      <p className="font-semibold text-sm text-gray-800">إنستا باي</p>
                      <p className="text-xs text-gray-400">تحويل فوري وآمن</p>
                    </div>
                  </div>
                  {paymentMethod === 'instapay' && (
                    <div className="mt-3 slide-down p-4 bg-gray-50 border border-gray-100 rounded-lg text-right">
                      <p className="font-bold text-gray-900 mb-3 text-sm">خطوات الدفع عبر إنستا باي</p>
                      <ol className="text-xs text-gray-600 space-y-1.5 leading-relaxed list-decimal list-inside">
                        <li>افتح تطبيق إنستا باي</li>
                        <li>
                          حوّل المبلغ <strong>{totalText}</strong> للرقم:{' '}
                          <span className="font-mono font-bold text-white bg-gray-900 px-2 py-0.5 rounded select-all">01026628476</span>
                        </li>
                        <li>أرسل صورة الإيصال على واتساب للتأكيد</li>
                      </ol>
                      <a href="https://wa.me/201026628476" target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-2 mt-4 bg-green-500 hover:bg-green-600 text-white font-bold text-xs px-4 py-2 rounded-lg transition">
                        <Phone size={13} />
                        إرسال الإيصال عبر واتساب
                      </a>
                    </div>
                  )}
                </label>
              </div>
            </div>

{/* ORDER DETAILS — مقفول، فوق زر الدفع — الإجمالي شامل الشحن */}
            <div className="mb-4">
              <div
                className="px-2 py-3 flex items-center gap-3 cursor-pointer"
                onClick={() => setPayAreaSummaryOpen(!payAreaSummaryOpen)}
              >
                <div className="relative w-12 h-12 bg-gray-100 rounded-lg overflow-visible shrink-0">
                  <img
                    src={cartItems[0]?.image || cartItems[0]?.images?.[0] || 'https://placehold.co/100'}
                    alt={cartItems[0]?.title || ''}
                    className="w-full h-full object-cover rounded-lg"
                  />
                  <span className="absolute -top-2 -right-2 bg-gray-900 text-white text-[12px] min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-sm font-bold shadow">
                    {checkoutPieceCount}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-700 text-sm leading-tight">الإجمالي</p>
                  <p className="text-sm text-gray-400 mt-0.5 font-normal">
                    {checkoutPieceCount} {checkoutPieceCount === 1 ? 'منتج' : 'منتجات'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <span className="block font-bold text-xl text-gray-900">ج.م {shownProductsAfter}.00</span>
                    <span className="block text-[12px] font-semibold text-red-700">
                      تكلفة الشحن: {shippingText}
                    </span>
                  </div>
                  <span className="bg-gray-100 text-gray-500 text-[12px] font-bold px-2 py-1 rounded-full">EGP</span>
                  <ChevronDown size={18} className={`text-gray-900 transition-transform ${payAreaSummaryOpen ? 'rotate-180' : ''}`} />
                </div>
              </div>

              {payAreaSummaryOpen && (
                <div className="mt-3 slide-down bg-white border border-gray-200 rounded-xl p-4 space-y-3">
                  {checkoutDisplayRows.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-3">
                      <div className="relative w-10 h-10 bg-gray-100 rounded-lg overflow-visible shrink-0">
                        <img src={item.image || item.images?.[0] || 'https://placehold.co/100'} alt={item.title} className="w-full h-full object-cover rounded-lg border border-gray-200" />
                        <span className="absolute -top-2 -right-2 bg-gray-900 text-white text-[12px] min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-sm font-bold shadow">{item.qty}</span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-800 leading-tight truncate">{item.title}</p>
                        {item.isOfferBenefit ? (
                    <p className="text-[12px] font-semibold text-emerald-700 mt-1">{item.isFreeOfferBenefit ? "هدية مجانية من العرض" : "خصم العرض"}</p>
                  ) : item.isCustomerChoiceGiftSelection ? (
                    <p className="text-[12px] font-semibold text-gray-500 mt-1">اختيار ضمن العرض</p>
                  ) : null}
                        {(item.selectedSize || item.selectedColor) && (
                          <p className="text-xs text-gray-400">
                            {[item.selectedSize, item.selectedColor].filter(Boolean).join(' / ')}
                          </p>
                        )}
                      </div>
                      <span className="text-sm font-bold text-gray-800 shrink-0">{item.isOfferBenefit && <span className="text-xs text-gray-400 line-through ml-1">ج.م {item.originalOfferPrice}.00</span>}ج.م {item.price * item.qty}.00</span>
                    </div>
                  ))}

                  <div className="pt-2 pb-1">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Tag size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                          type="text" name="discountCode" placeholder="كود الخصم"
                          enterKeyHint="go"
                          value={discountCode} onChange={e => setDiscountCode(e.target.value)}
                          className="rounded-focus w-full pr-8 pl-3 py-3.5 border border-gray-200 rounded-lg text-sm outline-none placeholder-gray-400 bg-gray-100 uppercase transition"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => applyPromoCode(discountCode, formData.email, formData.phone)} disabled={promoLoading}
                        className="rounded-focus bg-gray-50 text-gray-800 border border-gray-200 px-4 py-3.5 rounded-lg font-bold text-xs hover:bg-gray-100 transition-colors"
                      >
                        تطبيق
                      </button>
                    </div>
                    {discountError && <p className="text-red-500 text-[12px] mt-1.5 pr-1">{discountError}</p>}
                    {appliedPromo && <p className="promo-success pr-1">✓ {appliedPromo.message || ("تم تطبيق كود: " + appliedPromo.code)} <button onClick={removePromoCode} className="mr-2 text-red-400 hover:text-red-600 font-bold">✕</button></p>}
                  </div>

                  <div className="border-t border-gray-100 pt-3 space-y-1.5 text-sm">
                    {shownDiscount > 0 && <div className="flex justify-between text-gray-500"><span>قيمة المنتجات قبل الخصم</span><span className="text-gray-800 font-medium">ج.م {subtotal}.00</span></div>}
                    {shownDiscount > 0 && shownLines.filter((l) => Number(l.amount) > 0).map((l, idx) => (
                      <div key={idx} className="flex justify-between text-emerald-600">
                        <span>{l.label}</span>
                        <span className="font-bold">- ج.م {l.amount}.00</span>
                      </div>
                    ))}
                    <div className="flex justify-between text-gray-700 font-semibold"><span>سعر المنتجات</span><span>ج.م {shownProductsAfter}.00</span></div>
                    <div className="flex justify-between text-red-700 font-semibold text-sm">
                      <span>تكلفة الشحن</span>
                      <span>{shippingText}</span>
                    </div>
                    <div className="flex justify-between font-bold text-base pt-2 border-t border-gray-100">
                      <span>الإجمالي</span>
                      <span>{totalText}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* PAY LINE: طريقة الدفع المختارة فوق الزر مباشرة */}
            {payLine && (
              <div
                data-testid="pay-method-line"
                aria-label={payLine.text}
                className="flex items-center justify-between border border-gray-200 rounded-xl bg-gray-50 px-3.5 py-2.5 mb-3 text-xs"
              >
                <span className="font-semibold text-gray-500">{payLine.label}</span>
                <span className="font-bold text-gray-900">{payLine.value}</span>
              </div>
            )}

            {/* SUBMIT BUTTON */}
            <button
              type="submit"
              disabled={loading || shippingPending}
              className="pay-btn rounded-focus w-full font-bold py-4 rounded-xl text-base transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed mb-6"
            >
              {loading ? (
                <>
                  <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full"></span>
                  {paymentMethod === 'card' ? 'جارٍ تحضير بوابة الدفع...' : 'جارٍ المعالجة...'}
                </>
              ) : paymentMethod === 'card' ? (
                <>ادفع الآن — {totalText}</>
              ) : (
                <>تأكيد الطلب — {totalText}</>
              )}
            </button>

            <div className="flex flex-wrap justify-center gap-5 pt-4 border-t border-gray-200">
              <Link href="/policies/refund-policy" className="policy-link text-[12px] transition underline underline-offset-2">سياسة الاسترجاع</Link>
              <Link href="/policies/shipping-policy" className="policy-link text-[12px] transition underline underline-offset-2">سياسة الشحن</Link>
              <Link href="/policies/privacy-policy" className="policy-link text-[12px] transition underline underline-offset-2">سياسة الخصوصية</Link>
              <Link href="/policies/terms-of-service" className="policy-link text-[12px] transition underline underline-offset-2">الشروط والأحكام</Link>
            </div>

          </form>
        </div>

        {/* RIGHT COLUMN — Order Summary */}
        <div className="hidden lg:block w-full lg:w-[42%] bg-gray-100 border-r border-gray-200 order-1 lg:order-2">
          <div className="sticky top-[65px] px-8 py-12">

            <div className="space-y-5 mb-6 max-h-[320px] overflow-y-auto">
              {checkoutDisplayRows.map((item, idx) => (
                <div key={idx} className="flex items-center gap-4">
                  <div className="relative w-14 h-14 bg-gray-200 rounded-xl overflow-visible shrink-0">
                    <img src={item.image || item.images?.[0] || 'https://placehold.co/100'} alt={item.title} className="w-full h-full object-cover rounded-xl border border-gray-300" />
                    <span className="absolute -top-2 -right-2 bg-gray-900 text-white text-[12px] min-w-[20px] h-[20px] px-1 flex items-center justify-center rounded-sm font-bold shadow">{item.qty}</span>
                  </div>
                  <div className="flex-1 min-w-0">

                    <h4 className="font-semibold text-gray-800 text-sm leading-tight truncate">{item.title}</h4>
                    {item.isOfferBenefit ? (
                    <p className="text-[12px] font-semibold text-emerald-700 mt-1">{item.isFreeOfferBenefit ? "هدية مجانية من العرض" : "خصم العرض"}</p>
                  ) : item.isCustomerChoiceGiftSelection ? (
                    <p className="text-[12px] font-semibold text-gray-500 mt-1">اختيار ضمن العرض</p>
                  ) : null}

                    {(item.selectedSize || item.selectedColor) && (

                      <p className="text-xs text-gray-400 mt-0.5">

                        {[item.selectedSize ? `المقاس: ${item.selectedSize}` : null, item.selectedColor].filter(Boolean).join(' • ')}

                      </p>

                    )}

                  </div>
                  <span className="text-sm font-bold text-gray-800 shrink-0">{item.isOfferBenefit && <span className="text-xs text-gray-400 line-through ml-1">ج.م {item.originalOfferPrice}.00</span>}ج.م {item.price * item.qty}.00</span>
                </div>
              ))}
            </div>

            <div className="mb-6 pb-6 border-b border-gray-300">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Tag size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text" placeholder="كود الخصم"
                    value={discountCode} onChange={e => setDiscountCode(e.target.value)}
                    className="rounded-focus w-full pr-8 pl-3 py-3.5 border border-gray-200 rounded-lg text-sm outline-none placeholder-gray-400 bg-gray-50 uppercase transition"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => applyPromoCode(discountCode, formData.email, formData.phone)} disabled={promoLoading}
                  className="rounded-focus bg-gray-100 text-gray-800 border border-gray-200 px-4 py-3.5 rounded-lg font-bold text-xs hover:bg-gray-200 transition-colors"
                >
                  تطبيق
                </button>
              </div>
              {discountError && <p className="text-red-500 text-[12px] mt-1.5 pr-1">{discountError}</p>}
              {appliedPromo && <p className="promo-success pr-1">✓ {appliedPromo.message || ("تم تطبيق كود: " + appliedPromo.code)} <button onClick={removePromoCode} className="mr-2 text-red-400 hover:text-red-600 font-bold">✕</button></p>}
            </div>

            <div className="space-y-3">
              {shownDiscount > 0 && (
                <div className="flex justify-between items-center text-base">
                  <span className="text-gray-500">قيمة المنتجات قبل الخصم</span>
                  <span className="font-semibold text-gray-800">ج.م {subtotal}.00</span>
                </div>
              )}
              {shownDiscount > 0 && shownLines.filter((l) => Number(l.amount) > 0).map((l, idx) => (
                <div key={idx} className="flex justify-between items-center text-base text-emerald-600">
                  <span>{l.label}</span>
                  <span className="font-semibold">- ج.م {l.amount}.00</span>
                </div>
              ))}
              <div className="flex justify-between items-center text-base font-semibold text-gray-700">
                <span>سعر المنتجات</span>
                <span>ج.م {shownProductsAfter}.00</span>
              </div>
              <div className="flex justify-between items-center text-sm font-semibold text-red-700">
                <span>تكلفة الشحن</span>
                <span>{shippingText}</span>
              </div>
              <div className="flex justify-between items-center pt-4 border-t border-gray-300">
                <div>
                  <span className="text-xl font-bold text-gray-900">الإجمالي</span>
                  <span className="text-xs text-gray-400 mr-1.5">• جنيه مصري</span>
                </div>
                <span className="text-3xl font-bold text-gray-900">{totalText}</span>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-gray-300 flex justify-around text-center">
              {[
                { icon: <Shield size={15} />, label: 'دفع آمن' },
                { icon: <Truck size={15} />, label: 'استرجاع سهل' },
                { icon: <Phone size={15} />, label: 'دعم سريع' },
              ].map(b => (
                <div key={b.label} className="flex flex-col items-center gap-1.5">
                  <div className="w-8 h-8 bg-gray-200 rounded-full flex items-center justify-center text-gray-700">
                    {b.icon}
                  </div>
                  <span className="text-[12px] text-gray-400 font-medium">{b.label}</span>
                </div>
              ))}
            </div>

          </div>
        </div>

      </div>
    </div>
  );
}
