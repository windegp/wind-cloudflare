"use client";
import { orderDisplayLabel } from "@/lib/orderDisplayNumber";

import { resolveThankYouState, resolveThankYouOrderId, isKashierFailureRedirect, isLegacyCardReceipt, rendersReceiptBeforeVerification, PAYMENT_VIEW, resolveThankYouPaymentView, thankYouBoxCopy, thankYouHeading, isCelebratoryPaymentView, CHECKOUT_FAILURE_PATH } from "@/lib/checkoutThankYouState";
import { KASHIER_RETURN_FIELDS } from "@/lib/kashierReturn";
import { readConfirmedReceipt, saveConfirmedReceipt } from "@/lib/thankYouReceiptStore";
import { resolvePurchaseTotal } from "@/lib/purchaseTotal";
import { confirmLegacyCardThankYou } from "@/lib/legacyCardThankYou";
import { finishBrowserCheckoutAttempt } from "@/lib/checkoutAttemptBrowser";
import { useEffect, Suspense, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useCart } from "@/context/CartContext";
import { usePageReady, useGlobalLoader } from "@/context/GlobalLoaderContext";
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, ShoppingBag, Phone, Truck, Shield, Package, CreditCard, Banknote, Smartphone } from '@/components/icons-extra';
import { fbPixel } from "@/lib/fbTrack";
import { ttTrack, buildTtUserData } from "@/lib/ttTrack";
import { getCatalogId } from "@/lib/catalogId";
import { gaPurchase } from "@/lib/gaTrack";
import { buildCheckoutMetaUserData } from "@/lib/metaEventData";
import { DISPLAY_RECORD_KEY, knownPaymentMethod, parseDisplayRecord, mergeDisplayOrder, formatMoney } from "@/lib/thankYouDisplay";
import { markCompletedOrderExit } from "@/lib/completedOrderExit";
import { saveCustomerIdentity } from "@/lib/customerIdentity";

// قراءة الحالة في الخلفية بتباعد متزايد ثم توقف: لا سؤال متكرر بلا نهاية،
// ولا شاشة انتظار تبقى مفتوحة على طلب انتهى.
const STATUS_RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];
// حالة محايدة حين لا توجد أي نسخة محلية من الطلب: لا تدّعي دفعًا ولا تشكّك فيه.
const NO_RECEIPT_TEXT = "طلبك محفوظ. لعرض تفاصيل الطلب وتتبّعه استخدم رقم الهاتف من صفحة تتبّع الطلب.";
const PENDING_PAYMENT_TEXT = "الطلب محفوظ وحالة الدفع لا تزال قيد التحقق. إذا تم خصم المبلغ فلا تكرر الدفع. تواصل معنا برقم الطلب.";
const LAST_KNOWN_TEXT = "تعذر تحديث الحالة الآن. المعروض أدناه آخر حالة محفوظة لطلبك.";
// أثناء تأكيد الدفع مع البنك: سطر هادئ تحت الإيصال، لا شاشة تحقق تحجب الطلب.
const PENDING_NOTICE_TEXT = "جارٍ تأكيد الدفع لدى البنك…";

const PAYMENT_LABELS = {
  card:         { label: 'كارت / محفظة إلكترونية', icon: <CreditCard size={14} className="text-[#737373]" /> },
  card_success: { label: 'كارت / محفظة إلكترونية', icon: <CreditCard size={14} className="text-[#737373]" /> },
  cod:          { label: 'الدفع عند الاستلام',       icon: <Banknote   size={14} className="text-[#737373]" /> },
  instapay:     { label: 'إنستا باي',                icon: <Smartphone size={14} className="text-[#737373]" /> },
};

function SuccessContent() {
  const pathname = usePathname();
  const { clearCart } = useCart();
  const { signalPageReady } = usePageReady();
  const { isVisible: loaderActive } = useGlobalLoader();
  const searchParams = useSearchParams();
  // كاشير بيرجّع بعد الدفع بالمحفظة والـ orderId في اللينك هو UUID بتاع كاشير،
  // ورقم أوردرنا الحقيقي بيجي في merchantOrderId. لو اللينك مفيهوش رقم من
  // أرقامنا بنسيبه null فتعرض الصفحة الإيصال المخزّن محلياً (نفس سلوك لما
  // اللينك يخلص من المعاملات أصلاً). تغيير عرض فقط — لا يمس إنشاء الأوردر
  // ولا الدفع ولا الويب هوك.
  const orderId = resolveThankYouOrderId(searchParams.get('orderId'), searchParams.get('merchantOrderId'));
  const failedKashierRedirect = isKashierFailureRedirect(searchParams.get('paymentStatus'));
  // رجوع موقَّع يقول إن الدفع لم يكتمل: يُرسم كحالة فشل صريحة، لا كتأكيد.
  const [paymentFailed, setPaymentFailed] = useState(failedKashierRedirect);
  const [orderData, setOrderData] = useState(null);
  // لا شاشة تحقق في أول رسم أبدًا: الرسم الأول محايد، وشاشة التحقق لا تظهر إلا
  // بعد أن يقول السيرفر فعلاً إن الطلب ما زال قيد الدفع. (كانت التهيئة السابقة
  // ترسم شاشة «التحقق من الطلب» لأي رقم WIND-D- قبل وصول أي رد، فتظهر ومضة
  // تحقق — ومعها زر إعادة الفحص — لعميل دفع للتوِّ.)
  const [verification, setVerification] = useState(null);
  // false حتى ينتهي أول مرور للـeffect: يُرسم هيكل محايد بلا ادعاء ولا تحذير.
  const [ready, setReady] = useState(false);
  const [statusRefresh, setStatusRefresh] = useState(0);
  // رجوع كاشير الموقَّع قيد التحقق: نخفي زر «تحقق مرة أخرى» حتى ينتهي التحقق
  // الأول، فلا يرى العميل الذي دفع بنجاح زر إعادة تحقق في ومضة الانتظار.
  const [checkingReturn, setCheckingReturn] = useState(() => Boolean(searchParams.get("signature")));
  // زر «تحقق مرة أخرى» يظهر فقط حين يوجد فعلاً ما يُعاد فحصه (طلب قيد التحقق).
  const [canRetry, setCanRetry] = useState(false);
  // سطر محايد تحت الإيصال حين تفشل قراءة الحالة لطلب مؤكَّد: لا تحذير يهدم طلبًا تم.
  const [statusNotice, setStatusNotice] = useState("");
  // Display-only copy of the order saved at checkout (cash / InstaPay orders have no receipt).
  // It is never used for tracking, emails or payment checks.
  const [displayRecord, setDisplayRecord] = useState(null);
  useEffect(() => {
    try { setDisplayRecord(parseDisplayRecord(sessionStorage.getItem(DISPLAY_RECORD_KEY), orderId)); } catch (_) {}
  }, [orderId]);

  // زرار الرجوع من هنا بعد طلب مكتمل يودّي للرئيسية، مش لشيك آوت فاضي:
  // بنزرع علامة وصفحة الشيك آوت بتحوّل للرئيسية لو لقتها وسلة فاضية.
  useEffect(() => {
    if (orderId) markCompletedOrderExit(window.sessionStorage, orderId);
  }, [orderId]);

 useEffect(() => {
    let records = [];
    let storedReceipt = null;
    try {
      // الإيصال المحفوظ مربوط برقم الطلب ويبقى بعد إغلاق التاب أو فتح الرابط
      // في تاب آخر؛ هذا ما يمنع العودة إلى شاشة تحقق بلا مخرج لطلب مؤكَّد.
      storedReceipt = readConfirmedReceipt(window.localStorage, orderId);
      records = [
        storedReceipt ? JSON.stringify(storedReceipt) : null,
        sessionStorage.getItem("wind_durable_request_v1"),
        localStorage.getItem('pendingOrder'),
        sessionStorage.getItem("wind_last_confirmed_order_v1"),
      ];
    } catch (_) { /* Legacy confirmation never depends on browser receipt storage. */ }
    const state = resolveThankYouState(orderId, records);
    if (!state.durable) setVerification(null);
    const parsed = state.receipt;
    if (!parsed) {
      // لا نسخة محلية ولا توكن يقرأ الحالة: نص محايد ودلرلة لتتبّع الطلب،
      // ولا رسالة تطلب من العميل ألّا يعتمد على صفحة الشكر في طلب تم.
      if (state.durable) { setCanRetry(false); setVerification(NO_RECEIPT_TEXT); }
      setReady(true);
      return;
    }
    // يحفظ الإيصال المؤكَّد محليًا مربوطًا برقمه، ثم يحدّث الجلسة للتوافق.
    const rememberConfirmed = (receipt) => {
      saveConfirmedReceipt(window.localStorage, receipt);
      try { sessionStorage.setItem("wind_last_confirmed_order_v1", JSON.stringify(receipt)); } catch (_) {}
    };
    // Namespace, not a stale local flag, determines whether canonical payment verification applies.
    parsed.durable = state.durable;
    // رد الإرسال نفسه أكّد الطلب (الدفع عند الاستلام/إنستاباي): الإيصال يُرسم
    // فورًا بلا شاشة «جارٍ التحقق»، والفحص يكمل في الخلفية. البطاقة تبقى على
    // حالها لأنها `pending_payment` حتى الويب هوك.
    const immediate = rendersReceiptBeforeVerification(parsed);
    if (immediate) { setOrderData(parsed); setVerification(null); rememberConfirmed(parsed); setReady(true); }

    // ── حماية مزدوجة من تكرار Purchase ──────────────────────────────
    // الطبقة ١: sessionStorage — تمنع إعادة الإرسال طوال جلسة التاب الحالية
    //           (يبقى عند Refresh، يُمسح عند إغلاق التاب)
    // الطبقة ٢: orderId كـ event_id — Meta تُلغي التكرار تلقائياً
    //           إذا وصل نفس pixel_id + event_name + event_id في أقل من 48 ساعة
    if (!parsed.durable) setVerification(null);
    const purchaseGuardKey = `purchase_sent_${parsed.orderId}`;
    if (sessionStorage.getItem(purchaseGuardKey)) {
      // تم الإرسال من قبل في هذه الجلسة → أظهر البيانات فقط
      setOrderData(parsed);
      setVerification(null);
      rememberConfirmed(parsed);
      setReady(true);
      return;
    }

    setOrderData(parsed);
    setReady(true);
    let cancelled = false;
    let timer;

    const finishPurchase = () => {
      if (cancelled) return;
      setVerification(null);
      clearCart();
      localStorage.removeItem('pendingOrder');
      // نحفظ رقم/إيميل العميل على جهازه بعد طلب مؤكد فقط — الـAPI بيستخدمه
      // للتحقق من وجود أوردر حقيقي قبل إشعارات «عميل عنده أوردر».
      saveCustomerIdentity({
        phone: parsed.phone || parsed.formData?.phone || "",
        email: parsed.customerEmail || parsed.formData?.email || "",
      });

      // Include server-quoted automatic gifts as zero-value items in catalog
      // tracking, while keeping the purchase revenue equal to the amount paid.
      // Prefer server-quoted per-unit lines so free units carry zero item revenue.
      const purchaseLineItems = Array.isArray(parsed.lineItems) && parsed.lineItems.length
        ? parsed.lineItems
        : (parsed.cartItems || []).map((item) => ({
            productId: item.id,
            productHandle: item.handle || item.id,
            productTitle: item.title,
            price: item.price,
            quantity: item.qty,
            selectedColor: item.selectedColor,
          }));
      const purchaseContentIds = purchaseLineItems
        .filter(item => item.productHandle || item.productId)
        .map(item => getCatalogId(item.productHandle || item.productId, item.selectedColor));
      const purchaseContents = purchaseLineItems
        .filter(item => item.productHandle || item.productId)
        .map((item) => ({
          id: getCatalogId(item.productHandle || item.productId, item.selectedColor),
          quantity: Number(item.quantity) || 1,
          item_price: Number(item.price) || 0,
        }));
      const purchaseNumItems = purchaseLineItems.reduce(
        (sum, item) => sum + (Number(item.quantity) || 1),
        0
      );
      const purchaseItems = purchaseLineItems.map((item) => ({
        id: item.productHandle || item.productId || item.productTitle,
        title: item.productTitle || item.name,
        price: Number(item.price) || 0,
        qty: Number(item.quantity) || 1,
      }));

      // نرسل Purchase فقط لو عندنا إجمالي صالح (رقم حقيقي محدود). الصفر
      // الحقيقي (خصم 100%) إجمالي شرعي ويُرسل — الممنوع هو الإرسال بلا
      // إجمالي (undefined)، لأنه يظهر كمشتريات بقيمة 0 في ميتا. بلا أي
      // تحويل Number(): ‏null و"" كانا يتحولان لـ 0 بالغلط. لو الإجمالي
      // غير متوفر نتخطى الإرسال دون وضع علامة الإرسال، فيبقى الأوردر
      // قابلًا للإبلاغ عند إعادة تحميل لاحقة يتوفر فيها الإجمالي — مهم
      // لأن مسار الـ durable/الكارت لا يرسل Purchase من صفحة الشيك آوت،
      // فصفحة الشكر هي الإرسال الوحيد له.
      // 🧪 طلب تجريبي: ما يتبعتش Purchase ولا CompletePayment ولا GA، حتى لو
      // وصل هنا من مسار قديم. العلامة بتيجي من الشيك آوت.
      const purchaseTotal = parsed.isTest ? undefined : resolvePurchaseTotal(parsed.total);
      if (purchaseTotal !== undefined) {
        // ضع العلامة قبل الإرسال — حتى لو فشل لا نُعيد الإرسال
        sessionStorage.setItem(purchaseGuardKey, '1');
        // البكسل وحده: الجزء السيرفري لمهمة الـoutbox (`meta_purchase`)، بنفس
        // event_id. استدعاء fbTrack هنا كان بيضيف نسخة CAPI تانية لنفس الطلب.
        fbPixel("Purchase", {
          value: purchaseTotal,
          currency: "EGP",
          content_ids: purchaseContentIds,
          content_type: "product",
          contents: purchaseContents,
          num_items: purchaseNumItems,
          order_id: parsed.orderId || "",
          ...buildCheckoutMetaUserData(parsed.formData, {
            email: parsed.customerEmail,
            phone: parsed.phone,
          }),
        }, `Purchase-${parsed.orderId}`);
        // TikTok — مستقل تمامًا عن fbTrack أعلاه، بنفس فلسفة event_id المبني
        // على order_id (يُبنى داخل ttTrack.js نفسها، وليس مُستوردًا من هنا).
        ttTrack("CompletePayment", {
          value: purchaseTotal,
          currency: "EGP",
          content_ids: purchaseContentIds,
          num_items: purchaseNumItems,
          order_id: parsed.orderId || "",
          ...buildTtUserData(parsed.formData, {
            email: parsed.customerEmail,
            phone: parsed.phone,
          }),
        });
        gaPurchase(parsed.orderId || "", purchaseItems, purchaseTotal);
      }
    };

    // كاشير يعيد العميل بمعاملات موقّعة. نتحقق منها على السيرفر قبل أي شاشة
    // انتظار: لو رجع «paid» نرسم الإيصال مدفوعًا فورًا، ولو رجع «unverified»
    // نكمل بالاستطلاع الحالي ولا ندّعي أي دفع.
    const verifyKashierReturn = async () => {
      const returnParams = {};
      KASHIER_RETURN_FIELDS.forEach((field) => {
        const value = searchParams.get(field);
        if (value !== null) returnParams[field] = value;
      });
      const signature = searchParams.get("signature");
      if (signature !== null) returnParams.signature = signature;
      if (!returnParams.signature) return null;
      setCheckingReturn(true);
      try {
        const response = await fetch("/api/checkout-verify", { method: "POST", signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: parsed.orderId, quoteToken: parsed.quoteToken, returnParams }) });
        const result = await response.json();
        if (response.ok && (result?.status === "paid" || result?.status === "failed")) return result;
        return null;
      } catch (_) {
        return null;
      } finally {
        setCheckingReturn(false);
      }
    };

    const attempt = async (step = 0) => {
      if (parsed.durable) {
        // رجوع موقَّع يقول إن الدفع لم يكتمل — يُضبط من فحص رجوع كاشير أدناه.
        let verifiedFailure = false;
        // البطاقة: تحقّق من رجوع كاشير أولًا، فلا شاشة انتظار لو الدفع متحقَّق.
        if (String(parsed.paymentMethod || "").toLowerCase() === "card") {
          const verified = await verifyKashierReturn();
          if (cancelled) return;
          verifiedFailure = verified?.status === "failed";
          if (verified?.status === "paid") {
            parsed.total = resolvePurchaseTotal(verified.total, parsed.total);
            if (Number.isSafeInteger(verified.orderNumber) && verified.orderNumber >= 1001) parsed.orderNumber = verified.orderNumber;
            parsed.status = "paid";
            parsed.confirmedByServer = true;
            setOrderData({ ...parsed });
            setVerification(null);
            setCanRetry(false);
            rememberConfirmed(parsed);
            finishBrowserCheckoutAttempt(sessionStorage);
            sessionStorage.removeItem("wind_durable_request_v1");
            finishPurchase();
            return;
          }
        }
        // رجوع يقول إن الدفع لم يكتمل (موقَّع أو FAILURE): السيرفر هو المرجع
        // الأخير قبل الحكم — لو صار الطلب مدفوعًا فعلًا نعرضه مؤكدًا، وإلا
        // نعرض حالة فشل صريحة بلا أي صياغة تأكيد. لا تحويل لصفحة /failure حتى
        // لا يضيع رقم الطلب وسياقه، والعميل يرى ما حدث ويستطيع المحاولة.
        const signedFailure = verifiedFailure || failedKashierRedirect;
        if (signedFailure) {
          let serverResult = null;
          try {
            const response = await fetch("/api/checkout-status", { method: "POST", signal: AbortSignal.timeout(10000),
              headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: parsed.orderId, quoteToken: parsed.quoteToken }) });
            const result = await response.json();
            if (response.ok && (result.status === "paid" || result.status === "confirmed")) serverResult = result;
          } catch (_) { /* بلا رد سيرفر: نحكم من الرجوع الموقَّع */ }
          if (cancelled) return;
          if (serverResult) {
            parsed.total = resolvePurchaseTotal(serverResult.total, parsed.total);
            if (Number.isSafeInteger(serverResult.orderNumber) && serverResult.orderNumber >= 1001) parsed.orderNumber = serverResult.orderNumber;
            parsed.status = serverResult.status === "confirmed" ? "confirmed" : "paid";
            parsed.confirmedByServer = true;
            setOrderData({ ...parsed });
            setVerification(null);
            setCanRetry(false);
            setStatusNotice("");
            rememberConfirmed(parsed);
            finishBrowserCheckoutAttempt(sessionStorage);
            sessionStorage.removeItem("wind_durable_request_v1");
            finishPurchase();
            return;
          }
          // فشل مؤكد: العميل يُوجَّه إلى صفحة الفشل كما هو المعتاد. الحالة
          // الفاشلة الآمنة تُضبط قبل التحويل أيضًا، فتبقى بديلًا إن تعذّر
          // التحويل (متصفح يمنع التنقل أو اختبار) ولا تُعرض جملة تأكيد أبدًا.
          setPaymentFailed(true);
          setOrderData({ ...parsed });
          setVerification(null);
          setStatusNotice("");
          setCanRetry(false);
          // لا نمسح رقم المحاولة ولا الطلب المحفوظ: إعادة المحاولة من صفحة
          // الفشل تعيد استخدام نفس المعرّف، فلا يُنشأ طلب ثانٍ.
          window.location.replace(CHECKOUT_FAILURE_PATH);
          return;
        }

        // الإيصال يبقى معروضًا دائمًا: لا شاشة تحقق تحجب طلبًا موجودًا، فقط
        // سطر هادئ تحت الإيصال أثناء قراءة الحالة في الخلفية.
        if (!immediate) { setStatusNotice(PENDING_NOTICE_TEXT); setCanRetry(false); }
        try {
          const response = await fetch("/api/checkout-status", { method: "POST", signal: AbortSignal.timeout(10000),
            headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: parsed.orderId, quoteToken: parsed.quoteToken }) });
          const result = await response.json();
          if (cancelled) return;
          const confirmed = result.status === "paid" || (parsed.paymentMethod !== "card" && result.status === "confirmed");
          if (!response.ok || !confirmed) {
            if (failedKashierRedirect) {
              setPaymentFailed(true); setStatusNotice(""); setCanRetry(false);
              window.location.replace(CHECKOUT_FAILURE_PATH);
              return;
            }
            // إيصال أكّده السيرفر سابقًا لا يُهدم بردّ قراءة مخالف: يبقى كما هو
            // مع سطر محايد، بدل شاشة تحذير على طلب تم.
            setOrderData(parsed);
            setVerification(null);
            setStatusNotice(immediate ? LAST_KNOWN_TEXT : PENDING_PAYMENT_TEXT);
            setCanRetry(!immediate);
            if (step < STATUS_RETRY_DELAYS_MS.length) timer = setTimeout(() => attempt(step + 1), STATUS_RETRY_DELAYS_MS[step]);
            return;
          }
          // احتفظ بالإجمالي المحفوظ في الإيصال لو السيرفر لم يرجع إجماليًا —
          // استبداله بـ undefined كان يضيّع قيمة صحيحة ويحوّل الإرسال لقيمة 0.
          // والقبول صارم: رقم حقيقي محدود فقط؛ null و"" مرفوضان (Number() كان
          // يحوّلهما لـ 0 بالغلط)، والصفر الحقيقي (خصم 100%) مقبول.
          parsed.total = resolvePurchaseTotal(result.total, parsed.total);
          if (Number.isSafeInteger(result.orderNumber) && result.orderNumber >= 1001) parsed.orderNumber = result.orderNumber;
          parsed.status = result.status;
          parsed.confirmedByServer = true;
          setOrderData({ ...parsed });
          setVerification(null);
          setCanRetry(false);
          setStatusNotice("");
          rememberConfirmed(parsed);
          finishBrowserCheckoutAttempt(sessionStorage);
          sessionStorage.removeItem("wind_durable_request_v1");
          finishPurchase();
        } catch (_) {
          if (failedKashierRedirect) {
            setPaymentFailed(true); setStatusNotice(""); setCanRetry(false);
            window.location.replace(CHECKOUT_FAILURE_PATH);
            return;
          }
          if (cancelled) return;
          // طلب مؤكَّد + تعذر تحديث الحالة: يبقى الإيصال كما هو مع سطر محايد،
          // بدل تحذير يطلب من العميل ألّا يثق في صفحة تؤكد طلبه.
          setOrderData(parsed);
          setVerification(null);
          setStatusNotice(LAST_KNOWN_TEXT);
          setCanRetry(!immediate);
          return;
        }
      } else if (isLegacyCardReceipt(parsed)) {
        // Legacy card orders must be confirmed by the server before any paid
        // email or Purchase event. A stale pendingOrder alone is not payment.
        setVerification("جاري تأكيد الدفع مع كاشير...");
        const result = await confirmLegacyCardThankYou({
          receipt: parsed,
          attempts: failedKashierRedirect ? 1 : 6,
          intervalMs: 5000,
          onPaid: (serverResult) => {
            parsed.total = resolvePurchaseTotal(serverResult?.total, parsed.total);
            finishPurchase();
          },
          purchaseAlreadySent: Boolean(sessionStorage.getItem(purchaseGuardKey)),
        });
        if (cancelled || result.status === "paid") return;
        // رجوع يقول إن الدفع لم يكتمل: حالة فشل على نفس الصفحة، لا تحويل.
        if (failedKashierRedirect) {
          setPaymentFailed(true); setVerification(null); setStatusNotice(""); setCanRetry(false);
          window.location.replace(CHECKOUT_FAILURE_PATH);
          return;
        }
        if (result.status === "invalid") {
          setVerification("تعذر التحقق من بيانات الطلب. تواصل معنا برقم الطلب قبل تكرار الدفع.");
        } else if (result.status === "email_failed") {
          setVerification("تم تأكيد الدفع، لكن تعذر إرسال تأكيد الطلب الآن. تواصل معنا برقم الطلب.");
        } else {
          setVerification("الطلب محفوظ وحالة الدفع لا تزال قيد التحقق. إذا تم خصم المبلغ فلا تكرر الدفع. تواصل معنا برقم الطلب.");
        }
      } else {
        // COD / InstaPay receipts are display-only on this page; their order and
        // confirmation email were already handled at checkout.
        setVerification(null);
      }
    };
    attempt().catch(() => { if (!cancelled) setVerification("تعذر التحقق من الطلب. تواصل معنا قبل تكرار الدفع."); });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [statusRefresh, failedKashierRedirect]);

  // Signal readiness for GlobalLoader (thank you page is ready immediately)
  useEffect(() => {
    signalPageReady();
  }, [pathname, signalPageReady]);

  // أول رسم: هيكل محايد فقط — لا عنوان تحقق، ولا زر إعادة فحص، ولا تحذير.
  if (!ready) return (
    <div className="w-full max-w-md m-5 rounded-2xl border border-[#d9d9d9] p-6 text-right" dir="rtl">
      <p role="status" className="text-sm leading-7 text-[#545454]">جارٍ تحضير طلبك…</p>
    </div>
  );
  if (verification) return (
    <div className="w-full max-w-md m-5 rounded-2xl border border-amber-300 bg-amber-50 p-6 text-right" dir="rtl">
      <h1 className="text-xl font-bold text-amber-950 mb-3">التحقق من الطلب</h1>
      {(orderId || orderData?.orderId) && <p className="text-xs font-mono break-all mb-3">{orderDisplayLabel(orderData, orderId)}</p>}
      <p role="status" className="text-sm leading-7 text-amber-950">{verification}</p>
      {canRetry && !checkingReturn && <button type="button" onClick={() => setStatusRefresh(value => value + 1)} className="mt-4 rounded-lg bg-amber-950 px-4 py-3 text-white font-bold text-sm">تحقق مرة أخرى</button>}
      <div className="mt-5 text-sm"><Link href="/contact" className="underline">تواصل معنا لمراجعة حالة الطلب</Link>{verification === NO_RECEIPT_TEXT && <> · <Link href="/track-order" className="underline">تتبّع طلبك</Link></>}</div>
    </div>
  );
  const view = mergeDisplayOrder(orderData, displayRecord);
  // ترتيب السلطة: السيرفر ثم الرجوع الموقَّع ثم الإيصال المحلي. إيصال بطاقة
  // بلا حالة = بانتظار، لا تأكيد.
  const paymentView = resolveThankYouPaymentView({
    status: view?.status,
    paymentMethod: view?.paymentMethod,
    signedFailure: paymentFailed,
    durable: Boolean(orderData?.durable) || String(view?.orderId || orderId || "").startsWith("WIND-D-"),
  });
  const celebratory = isCelebratoryPaymentView(paymentView);
  const boxCopy = thankYouBoxCopy(paymentView);
  const method = knownPaymentMethod(view?.paymentMethod);
  const paymentInfo = method ? PAYMENT_LABELS[method] : null;
  const label = orderDisplayLabel(view, orderId);
  const shownLabel = label.startsWith("#") ? label : `#${label}`;
  const form = view?.formData || null;
  const items = Array.isArray(view?.lineItems) && view.lineItems.length ? view.lineItems : [];
  const discount = Number(view?.discount) || 0;
  const hasShipping = view?.shipping !== undefined && view?.shipping !== null && view?.shipping !== "";
  const shippingValue = Number(view?.shipping) || 0;
  const firstName = form?.firstName || "";
  const addressLines = form ? [
    `${form.firstName || ""} ${form.lastName || ""}`.trim(),
    form.address,
    [form.city, form.governorate].filter(Boolean).join("، "),
    form.phone,
  ].filter(Boolean) : [];

  const ACCENT = "#3a76b5";
  const Field = ({ title, children }) => (
    <div className="mb-5">
      <p className="text-sm font-bold text-[#333] mb-1.5">{title}</p>
      <div className="text-sm text-[#545454] leading-7">{children}</div>
    </div>
  );
  const subtotalShown = view?.subtotal !== undefined && view?.subtotal !== null && view?.subtotal !== "";

  return (
    <div className="w-full bg-white lg:bg-[linear-gradient(to_right,#ffffff_50%,#fafafa_50%)] text-[#333]">
      <div dir="ltr" className="mx-auto max-w-[1100px] grid grid-cols-1 lg:grid-cols-2">

        {/* 1. Check + order number + thanks */}
        <header dir="rtl" className="px-5 pt-7 pb-4 lg:col-start-1 lg:pt-14 lg:pl-8 lg:pr-12">
          <p className="text-2xl font-normal text-[#333] mb-6">WIND <span className="text-[#737373]">Shopping</span></p>
          <div className="flex items-center gap-4">
            <span className="w-12 h-12 shrink-0 rounded-full border-2 flex items-center justify-center"
                  style={celebratory ? { borderColor: ACCENT, color: ACCENT } : { borderColor: '#d9d9d9', color: '#737373' }}>
              {celebratory ? (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              ) : (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-neutral="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3.2 2" /></svg>
              )}
            </span>
            <div className="min-w-0">
              {(orderId || orderData?.orderId) && (
                <p className="text-sm text-[#545454]">طلب <bdi dir="ltr" className="font-mono">{shownLabel}</bdi></p>
              )}
              <h1 className="text-2xl text-[#333] leading-snug">{thankYouHeading(paymentView, firstName)}</h1>
            </div>
          </div>
        </header>

        {/* 2. Confirmed box */}
        <section dir="rtl" className="px-5 py-2 lg:col-start-1 lg:pl-8 lg:pr-12">
          <div className="rounded-lg border border-[#d9d9d9] p-4">
            <h2 className="text-base font-bold text-[#333] mb-1">{boxCopy.heading}</h2>
            <p className="text-sm text-[#545454] leading-7">{boxCopy.body}</p>
            {paymentView === PAYMENT_VIEW.FAILED && (
              <Link href="/checkout" className="mt-3 inline-block rounded-lg bg-[#333] px-4 py-2 text-xs font-bold text-white">إعادة المحاولة</Link>
            )}
            {statusNotice && paymentView !== PAYMENT_VIEW.FAILED && <p className="mt-2 text-xs leading-6 text-[#737373]">{statusNotice}</p>}
            {canRetry && !checkingReturn && paymentView !== PAYMENT_VIEW.FAILED && <button type="button" onClick={() => setStatusRefresh(value => value + 1)} className="mt-3 rounded-lg border border-[#d9d9d9] px-3 py-2 text-xs font-bold text-[#333]">تحقق مرة أخرى</button>}
          </div>
        </section>

        {/* 3. Order summary: stacked on phones, right column on desktop */}
        {(items.length > 0 || view?.total) && (
          <aside dir="rtl" className="mt-4 lg:mt-0 bg-[#fafafa] border-y border-[#e1e1e1] lg:border-y-0 lg:border-l px-5 py-6 lg:col-start-2 lg:row-start-1 lg:row-span-4 lg:pt-14 lg:pr-8 lg:pl-12 lg:bg-transparent">
            {items.length > 0 && (
              <ul className="space-y-4 mb-5">
                {items.map((item, i) => {
                  const qty = Number(item.quantity) || 1;
                  const price = Number(item.price) || 0;
                  const meta = [item.selectedSize, item.selectedColor].filter(Boolean).join(" · ");
                  return (
                    <li key={i} className="flex items-center gap-3">
                      <div className="relative w-16 h-16 shrink-0 rounded-lg border border-[#d9d9d9] bg-white">
                        {item.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.image} alt={item.title || "منتج من طلبك"} loading="lazy" decoding="async" className="w-full h-full object-cover rounded-lg" />
                        ) : null}
                        <span className="absolute -top-2 -left-2 min-w-[22px] h-[22px] px-1 rounded-full bg-[#737373] text-white text-xs font-medium flex items-center justify-center">{qty}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-[#333] leading-snug">{item.productTitle || item.name}</p>
                        {meta && <p className="text-xs text-[#737373] mt-0.5">{meta}</p>}
                      </div>
                      <p className="text-sm text-[#333] shrink-0">{price === 0 ? "هدية" : formatMoney(price * qty)}</p>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="border-t border-[#d9d9d9] pt-4 space-y-2 text-sm text-[#545454]">
              {subtotalShown && <div className="flex justify-between"><span>المجموع الفرعي</span><span className="text-[#333]">{formatMoney(view.subtotal)}</span></div>}
              {discount > 0 && <div className="flex justify-between"><span>الخصم</span><span className="text-[#333]">- {formatMoney(discount)}</span></div>}
              {hasShipping && <div className="flex justify-between"><span>الشحن</span><span className="text-[#333]">{shippingValue === 0 ? "مجاني" : formatMoney(shippingValue)}</span></div>}
            </div>
            {view?.total && (
              <div className="border-t border-[#d9d9d9] mt-4 pt-4 flex justify-between items-baseline">
                <span className="text-base text-[#333]">الإجمالي</span>
                <span className="flex items-baseline gap-2"><span className="text-xs text-[#737373]">EGP</span><span className="text-2xl text-[#333]">{formatMoney(view.total)}</span></span>
              </div>
            )}
          </aside>
        )}

        {/* 4. Customer information */}
        <section dir="rtl" className="px-5 py-2 lg:col-start-1 lg:pl-8 lg:pr-12">
          <div className="rounded-lg border border-[#d9d9d9] p-4 mt-2">
            <h2 className="text-base font-bold text-[#333] mb-4">معلومات العميل</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-6">
              <div>
                {view?.customerEmail && <Field title="معلومات التواصل"><bdi dir="ltr">{view.customerEmail}</bdi></Field>}
                {addressLines.length > 0 && (
                  <Field title="عنوان الشحن">{addressLines.map((line, i) => <span key={i} className="block">{line}</span>)}</Field>
                )}
                <Field title="طريقة الشحن">شحن قياسي · ٢ - ٥ أيام عمل</Field>
              </div>
              <div>
                {paymentInfo && (
                  <Field title="طريقة الدفع"><span className="inline-flex items-center gap-2">{paymentInfo.icon}{paymentInfo.label}</span></Field>
                )}
                {addressLines.length > 0 && (
                  <Field title="عنوان الفاتورة">{addressLines.map((line, i) => <span key={i} className="block">{line}</span>)}</Field>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* 5. Help + continue shopping */}
        <footer dir="rtl" className="px-5 pt-4 pb-10 lg:col-start-1 lg:pl-8 lg:pr-12 flex flex-col-reverse gap-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-[#545454] text-center sm:text-right">
            محتاج مساعدة؟{' '}
            <a href="https://wa.me/201026628476" target="_blank" rel="noreferrer" className="hover:underline" style={{ color: ACCENT }}>تواصل معنا</a>
          </p>
          <Link href="/" className="inline-flex items-center justify-center min-h-[52px] px-8 rounded-md text-white text-base font-medium" style={{ backgroundColor: ACCENT }}>
            متابعة التسوق
          </Link>
        </footer>
      </div>
    </div>
  );
}

export default function SuccessPage() {
  return (
    <div className="min-h-[70vh] w-full bg-white flex flex-col items-center justify-start" dir="rtl">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&display=swap');
        * { font-family:var(--font-store),system-ui,sans-serif; }
      `}</style>
      <Suspense fallback={
        <div className="flex flex-col items-center gap-3 py-20">
          <div className="w-10 h-10 border-4 border-[#3a76b5] border-t-transparent rounded-full animate-spin"></div>
          <p className="text-[#3a76b5] font-bold animate-pulse">جاري تأكيد الطلب...</p>
        </div>
      }>
        <SuccessContent />
      </Suspense>
    </div>
  );
}
