"use client";
import { orderDisplayLabel } from "@/lib/orderDisplayNumber";

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { adminFetch } from "@/lib/adminFetch";
import TestModeToggle from "@/components/admin/TestModeToggle";
import { FULFILLMENT_OPTIONS, PAYMENT_OPTIONS, paymentOptionLabel, canEditPayment, normalizeFulfillment, paymentBadge, matchesStatusFilter } from "@/lib/fulfillmentStatus";
import { isTestOrder } from "@/lib/analytics-helpers";
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { compareOrdersDesc, fillVisible, isRestorable, isVisibleInTab, nextTarget, pageRows, mergeById, parseListUrl, buildListUrl, loadTabs, saveTabs, loadUi, saveUi, orderKind, ORDER_KINDS } from "@/lib/ordersListState";
import { ShoppingBag, Search, Filter, Monitor, Archive, Layers, ChevronLeft, ChevronRight, Trash2, AlertTriangle, X, Download } from '@/components/icons-extra';

export const dynamic = 'force-dynamic';

// Shopify-like badge colors. Class names live here because Tailwind only scans src/app and src/components.
const FULFILLMENT_BADGE = {
  unfulfilled: 'bg-[#ffeb78] text-[#4f4700]',
  prepared: 'bg-[#a4e8f2] text-[#00424e]',
  shipped: 'bg-[#e3e3e3] text-[#303030]',
  delivered: 'bg-[#cdfee1] text-[#0c5132]',
  returned: 'bg-[#ffd6a4] text-[#5e4200]',
  cancelled: 'bg-[#fed1d7] text-[#8e0b21]',
};
const PAYMENT_TONE = {
  gray: 'bg-[#e3e3e3] text-[#303030]',
  orange: 'bg-[#ffd6a4] text-[#5e4200]',
  red: 'bg-[#fed1d7] text-[#8e0b21]',
  blue: 'bg-[#a4e8f2] text-[#00424e]',
};

export default function OrdersListPage() {
  // 🔥 مصدر الحقيقة (الداتا الخام)
  const [allRawOrders, setAllRawOrders] = useState([]);
  const [filteredOrders, setFilteredOrders] = useState([]);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState('wind'); 
  const [currentPage, setCurrentPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [savingId, setSavingId] = useState(null);
  
  const fetchLimit = 10; 
  const itemsPerPage = 10;
  
  // إزاحة الصفحة التالية في الـ API (بدل مؤشر مستند Firestore).
  const [hasMore, setHasMore] = useState(true);
  const [isLoading, setIsLoading] = useState(false); 
  
  const [selectedOrders, setSelectedOrders] = useState([]);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  
  const [isArchiveVisible, setIsArchiveVisible] = useState(true); // WIND مرئي افتراضياً
  const [isExporting, setIsExporting] = useState(false);

  // 🔥 In-memory cache للتابات — بيمنع إعادة الجلب لو رجعت لتاب اتجلب قبل كده
  // { [tab]: { orders, cursor, hasMore, fetchedAt } } — نفس الداتا محفوظة في sessionStorage
  // فلما ترجع من صفحة طلب بتلاقي القائمة زي ما سبتها بدون أي read جديد.
  const tabStateRef = useRef({});
  const loadingRef = useRef(false);
  const pendingPageRef = useRef(null);
  const pendingScrollRef = useRef(null);
  const filterKeyRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [fetchedAt, setFetchedAt] = useState(0);

  const router = useRouter();

  // ==========================================
  // 🔥 1. دالة سحب الطلبات (محسنة ومحمية)
  // ==========================================
  // أضف هذا الـ State في الأعلى مع الـ States الأخرى
  const [initialLoadDone, setInitialLoadDone] = useState(false);

  const persistTabs = () => {
    try { saveTabs(window.sessionStorage, tabStateRef.current); } catch (_) {}
  };
  // يعدّل كل التابات المحفوظة (تغيير حالة/حذف) ويحفظها
  const mapTabs = (fn) => {
    Object.keys(tabStateRef.current).forEach((k) => {
      tabStateRef.current[k] = { ...tabStateRef.current[k], orders: fn(tabStateRef.current[k].orders || []) };
    });
    persistTabs();
  };

  // loadMore=false: أول صفحة (20 read). loadMore=true: الصفحة اللي بعد آخر طلب محمّل
  // بمؤشر (Created at + id) — 20 read بالظبط وبدون تكرار.
  const fetchOrders = useCallback(async (tab, loadMore = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setIsLoading(true);
    try {
      // القائمة تأتي من API السيرفر (/api/admin/orders) — قراءة المتصفح
      // المباشرة مرفوضة للموظفين في قواعد Firestore (للمالك فقط).
      const prev = loadMore ? tabStateRef.current[tab] : null;
      const startState = prev || { orders: [], cursor: null, hasMore: true, fetchedAt: Date.now() };
      // صفحات خام (10 طلبات لكل طلب API) لحد ما يبقى عندنا 10 طلبات ظاهرة فعلاً للصفحة،
      // أو تخلص الداتا، أو نوصل للحد الأقصى لكل ضغطة.
      const fetchPage = async (cursor) => {
        let url = `/api/admin/orders?tab=${encodeURIComponent(tab)}&limit=${fetchLimit}`;
        if (cursor) {
          url += `&afterCreated=${encodeURIComponent(cursor.afterCreated)}&afterId=${encodeURIComponent(cursor.afterId)}`;
        }
        const res = await adminFetch(url);
        const body = await res.json();
        if (!res.ok || !body?.success) {
          throw new Error(body?.error || "orders_list_failed");
        }
        return {
          orders: Array.isArray(body.orders) ? body.orders : [],
          nextCursor: body.nextCursor || null,
          hasMore: body.hasMore === true,
        };
      };
      const { state: next } = await fillVisible({
        state: startState,
        tab,
        target: nextTarget(startState.orders, tab),
        fetchPage,
      });
      tabStateRef.current[tab] = next;
      persistTabs();
      setFetchedAt(next.fetchedAt);
      // لو المستخدم غيّر التاب أثناء التحميل ما نكتبش فوق شاشته
      if (activeTabRef.current === tab) {
        setAllRawOrders(next.orders);
        setHasMore(next.hasMore);
      }
    } catch (err) {
      console.error("WIND Error: Fetch failed", err);
    } finally {
      loadingRef.current = false;
      setIsLoading(false);
    }
  }, []);

  const activeTabRef = useRef('wind');
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);

  // استرجاع الحالة عند الدخول: التاب/الصفحة من الرابط، والداتا من sessionStorage
  useEffect(() => {
    const store = window.sessionStorage;
    const url = parseListUrl(window.location.search);
    const ui = loadUi(store) || {};
    const tabs = loadTabs(store);
    // قائمة قديمة (أكتر من ~3 دقايق) أو تاب السلات المتروكة: ما نعرضهاش، نجيب من جديد
    Object.keys(tabs).forEach((k) => { if (!isRestorable(k, tabs[k])) delete tabs[k]; });
    tabStateRef.current = tabs;
    try { saveTabs(store, tabs); } catch (_) {}
    const tab = url.tab || (['wind', 'shopify', 'all', 'abandoned'].includes(ui.tab) ? ui.tab : 'wind');
    activeTabRef.current = tab;
    setActiveTab(tab);
    const cached = tabs[tab];
    if (cached) {
      setAllRawOrders(cached.orders);
      setHasMore(cached.hasMore);
      setFetchedAt(cached.fetchedAt);
      setIsArchiveVisible(true);
      if (ui.tab === tab && typeof ui.statusFilter === 'string') setStatusFilter(ui.statusFilter);
      if (ui.tab === tab && typeof ui.search === 'string') setSearch(ui.search);
      pendingPageRef.current = url.page || (ui.tab === tab ? ui.page : null) || null;
      if (ui.tab === tab && Number.isFinite(ui.scrollY)) pendingScrollRef.current = ui.scrollY;
    } else {
      setIsArchiveVisible(tab === 'wind' || tab === 'abandoned');
    }
    setReady(true);
  }, []);

  // ==========================================
  // 🔥 2. التحكم الآمن في التابات (يمنع الـ Loop)
  // ==========================================
  useEffect(() => {
    if (ready && isArchiveVisible && !tabStateRef.current[activeTab] && !loadingRef.current) {
      fetchOrders(activeTab, false);
    }
  }, [activeTab, isArchiveVisible, ready, fetchOrders]);

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    activeTabRef.current = tab;
    setSearch("");
    setSelectedOrders([]);
    pendingPageRef.current = null;
    let cached = tabStateRef.current[tab];
    if (cached && !isRestorable(tab, cached)) { delete tabStateRef.current[tab]; persistTabs(); cached = null; }
    if (cached) {
      setAllRawOrders(cached.orders);
      setHasMore(cached.hasMore);
      setFetchedAt(cached.fetchedAt);
      setIsArchiveVisible(true);
    } else {
      setAllRawOrders([]);
      setHasMore(true);
      setFetchedAt(0);
      setIsArchiveVisible(tab === 'wind' || tab === 'abandoned');
    }
  };

  // زرار التحديث: بيمسح تاب واحد ويجيب أول صفحة من جديد (20 read)
  const refreshList = () => {
    if (loadingRef.current) return;
    delete tabStateRef.current[activeTab];
    persistTabs();
    pendingPageRef.current = null;
    setAllRawOrders([]);
    setSelectedOrders([]);
    setCurrentPage(1);
    fetchOrders(activeTab, false);
  };

  // ==========================================
  // 🔥 3. الفلترة المحلية (0 Reads)
  // ==========================================
  useEffect(() => {
    if ((activeTab === 'shopify' || activeTab === 'all') && !isArchiveVisible) {
      setFilteredOrders([]);
      return;
    }

    // نفس شروط العرض القديمة بالظبط (محذوف / سلات / مصدر الطلب)، بدالة مشتركة مع التحميل
    let result = allRawOrders.filter(o => isVisibleInTab(o, activeTab));
    if (activeTab !== 'abandoned') {
      result = result.filter(o => matchesStatusFilter(o, statusFilter));
    }

    if (search) {
      result = result.filter(o => 
        orderDisplayLabel(o).toLowerCase().includes(search.toLowerCase()) ||
        o.Name?.toLowerCase().includes(search.toLowerCase()) || 
        o.Email?.toLowerCase().includes(search.toLowerCase()) ||
        o.Phone?.includes(search)
      );
    }

    // ترتيب بالوقت الفعلي (الطلبات القديمة محفوظة بصيغة تاريخ تانية فالترتيب النصي بيغلط)
    result.sort(compareOrdersDesc);
    // لسه فيه داتا: نعرض صفحات كاملة (10) بس؛ الباقي اتقرا وبينتظر الصفحة الجاية
    result = pageRows(result, { hasMore, filtersActive: !!search || (activeTab !== 'abandoned' && statusFilter !== 'all') });

    setFilteredOrders(result);
    // نرجع لأول صفحة فقط لما التاب/البحث/الفلتر يتغيّر — مش لما نحمّل المزيد
    const key = `${activeTab}|${search}|${statusFilter}`;
    const pages = Math.max(1, Math.ceil(result.length / itemsPerPage));
    if (pendingPageRef.current && result.length === 0) {
      // أول رندر قبل ما الداتا المحفوظة توصل: نسيب الصفحة المطلوبة لحد ما تظهر الصفوف
    } else if (pendingPageRef.current) {
      setCurrentPage(Math.min(pendingPageRef.current, pages));
      pendingPageRef.current = null;
    } else if (filterKeyRef.current !== key) {
      setCurrentPage(1);
    } else {
      setCurrentPage((p) => Math.min(p, pages));
    }
    filterKeyRef.current = key;
  }, [search, activeTab, allRawOrders, isArchiveVisible, statusFilter, hasMore]);

  // حفظ مكان المستخدم: الرابط (?tab&page) + sessionStorage (فلتر/بحث/سكرول)
  const scrollYRef = useRef(0);
  useEffect(() => {
    if (!ready) return;
    try { window.history.replaceState(window.history.state, '', buildListUrl(activeTab, currentPage)); } catch (_) {}
    saveUi(window.sessionStorage, { tab: activeTab, page: currentPage, statusFilter, search, scrollY: scrollYRef.current });
  }, [ready, activeTab, currentPage, statusFilter, search]);
  useEffect(() => {
    let t = null;
    const onScroll = () => {
      scrollYRef.current = window.scrollY;
      if (t) return;
      t = setTimeout(() => {
        t = null;
        const ui = loadUi(window.sessionStorage) || {};
        saveUi(window.sessionStorage, { ...ui, scrollY: scrollYRef.current });
      }, 200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (t) clearTimeout(t); };
  }, []);
  // رجوع السكرول بعد ما الصفوف تترسم
  useEffect(() => {
    if (pendingScrollRef.current !== null && filteredOrders.length > 0 && currentPage >= 1) {
      const y = pendingScrollRef.current;
      pendingScrollRef.current = null;
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }, [filteredOrders, currentPage]);

  // تعديل طلب واحد عبر مسار السيرفر — يرجع الحقول المكتوبة لتُطبَّق محليًا
  // بنفس الشكل الذي كانت الصفحة تكتبه وتعرضه.
  const patchOrder = async (orderId, payload) => {
    const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body?.success) throw new Error(body?.error || "order_patch_failed");
    return body.patch || {};
  };

  // تغيير سريع لحالة التجهيز من القائمة (نفس الحقل المستخدم في صفحة التفاصيل والتتبع)
  const changeFulfillment = async (order, value) => {
    if (savingId) return;
    const label = FULFILLMENT_OPTIONS.find((o) => o.value === value)?.label || value;
    if ((value === 'cancelled' || value === 'returned') &&
        !window.confirm(`تأكيد تغيير حالة الطلب إلى "${label}"؟ لن يتم تعديل المخزون ولا الإحصائيات.`)) return;
    setSavingId(order.id);
    try {
      // الكتابة على السيرفر (حساب الخدمة) — نفس الحقول بالضبط:
      // fulfillmentUpdatedAtMs = وقت التغيير اليدوي، ويب هوك بوسطة بيستخدمه
      // عشان ما يغطّيش على تغيير عمله موظف بعد الحدث.
      const written = await patchOrder(order.id, { action: "fulfillment", value });
      const patch = (list) => (list || []).map((o) => (o.id === order.id ? { ...o, ...written } : o));
      setAllRawOrders(patch);
      mapTabs(patch);
    } catch (e) {
      console.error("Failed to update fulfillment status:", e);
      alert("تعذر حفظ الحالة. حاول تاني.");
    } finally {
      setSavingId(null);
    }
  };

  // حالة الدفع يدوياً لطلبات الكاش والإنستا باي فقط (الكارت من الويب هوك)
  const changePayment = async (order, value) => {
    if (savingId || !canEditPayment(order)) return;
    const label = PAYMENT_OPTIONS.find((o) => o.value === value)?.label || value;
    if (value === 'refunded' && !window.confirm(`تأكيد تغيير حالة الدفع إلى "${label}"؟ لن يتم تعديل الإحصائيات.`)) return;
    setSavingId(order.id);
    try {
      const written = await patchOrder(order.id, { action: "payment", value });
      const patch = (list) => (list || []).map((o) => (o.id === order.id ? { ...o, ...written } : o));
      setAllRawOrders(patch);
      mapTabs(patch);
    } catch (e) {
      console.error("Failed to update payment status:", e);
      alert("تعذر حفظ حالة الدفع. حاول تاني.");
    } finally {
      setSavingId(null);
    }
  };

  // ==========================================
  // دوال الحذف والتصدير الأصلية بتاعتك
  // ==========================================
  const handleDeleteSelected = async () => {
    setIsDeleting(true);
    try {
      // الحذف والعدّادات في commit واحد على السيرفر (نفس دلالة الـ batch
      // القديمة: الطلب "abandoned" لا يُخصم من العدّادات).
      const res = await adminFetch("/api/admin/orders/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedOrders }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) throw new Error(body?.error || "bulk_delete_failed");

      const updated = allRawOrders.filter(o => !selectedOrders.includes(o.id));
      mapTabs((list) => list.filter(o => !selectedOrders.includes(o.id)));
      setAllRawOrders(updated);
      setSelectedOrders([]);
      setShowDeleteModal(false);
      
    } catch (error) {
      console.error("WIND Error: Batch delete & decrement failed", error);
      alert("حدث خطأ أثناء الحذف وتحديث الإحصائيات");
    } finally {
      setIsDeleting(false);
    }
  };

  // 🔥 دالة التصدير الذكية: تسحب القسم الكامل عند الضغط فقط
  const exportOrdersToExcel = async () => {
    if (isExporting) return;
    
    // تأكيد من المستخدم لو العدد كبير (اختياري)
    const confirmExport = confirm(`هل تريد تصدير كافة طلبات قسم (${activeTab === 'wind' ? 'موقع ويند' : activeTab === 'abandoned' ? 'السلات المتروكة' : 'الأرشيف'})؟ قد يستغرق ذلك ثواني.`);
    if (!confirmExport) return;

    setIsExporting(true);

    try {
      // التصدير يسحب القسم الكامل من API السيرفر على دفعات —
      // قراءة المتصفح المباشرة مرفوضة للموظفين في قواعد Firestore.
      let allExportData = [];
      let cursor = null;
      let fetchMore = true;

      while (fetchMore) {
        const res = await adminFetch(
          `/api/admin/orders?tab=${encodeURIComponent(activeTab)}&limit=500${cursor ? `&afterCreated=${encodeURIComponent(cursor.afterCreated)}&afterId=${encodeURIComponent(cursor.afterId)}` : ''}`,
        );
        const body = await res.json();
        if (!res.ok || !body?.success) {
          throw new Error(body?.error || "orders_list_failed");
        }
        const docsData = Array.isArray(body.orders) ? body.orders : [];

        if (docsData.length === 0) {
          fetchMore = false;
        } else {
          allExportData = mergeById(allExportData, docsData);
          cursor = body.nextCursor || null;
          if (!cursor) fetchMore = false;

          // لو الدفعة أقل من 500 يبقى خلصنا كل الداتا اللي في السيرفر للقسم ده
          if (docsData.length < 500) fetchMore = false;
        }
      }

      // 🧪 الطلبات التجريبية بتتشال من الملف المصدَّر (تقارير ومراجعة حسابات).
      const exportableData = allExportData.filter(o => !isTestOrder(o));
      const testRowsSkipped = allExportData.length - exportableData.length;

      // 2. 🔍 الفلترة النهائية: نفس تصنيف القائمة (`orderKind`) حتى يطابق
      // الملف المصدَّر ما يراه المستخدم على الشاشة، بلا تصنيف ثانٍ يخالفه.
      let finalFilteredData = exportableData.filter((o) => {
        if (o['Financial Status'] === 'deleted') return false;
        const kind = orderKind(o);
        if (kind === ORDER_KINDS.DELETED || kind === ORDER_KINDS.CONVERTED) return false;
        if (activeTab === 'abandoned') return kind === ORDER_KINDS.ABANDONED;
        if (kind === ORDER_KINDS.ABANDONED) return false;
        if (activeTab === 'wind') return o.data_source === 'WIND_Web';
        if (activeTab === 'shopify') return o.data_source === 'Shopify_Import' || !o.data_source;
        return true; // لحالة 'all'
      });

      if (finalFilteredData.length === 0) {
        alert("لا توجد بيانات لتصديرها في هذا القسم.");
        setIsExporting(false);
        return;
      }

      if (testRowsSkipped > 0) {
        alert(`تم استبعاد ${testRowsSkipped} طلب تجريبي من الملف.`);
      }

      // 3. 📄 توليد ملف الـ CSV
      const headers = ["Order Number,Date,Customer Name,Email,Phone,Product,Quantity,Total,Status,Source"];
      const rows = finalFilteredData.map(o => {
        const isWind = o.data_source === 'WIND_Web';
        const orderLink = isWind ? (o.Name || '') : (o.Name?.replace('#', '') || '');
        const date = o['Created at']?.split(' ')[0] || o['Created at'] || '';
        const customerName = (o['Billing Name'] || 'عميل مجهول').replace(/"/g, '""');
        const email = (o.Email || '').toLowerCase();
        const phone = (o.Phone || o['Shipping Phone'] || '').replace(/[^0-9+]/g, '');
        const product = (isWind ? (o.lineItems?.[0]?.name || '') : (o['Lineitem name'] || '')).replace(/"/g, '""');
        const qty = isWind ? (o.lineItems?.[0]?.quantity || 1) : (o['Lineitem quantity'] || 1);
        const total = o.Total || 0;
        const status = o['Financial Status'] || '';
        const source = o.data_source || 'Shopify_Import';

        return `"${Number.isSafeInteger(o["Order Number"]) && o["Order Number"] >= 1001 ? orderDisplayLabel(o) : orderLink}","${date}","${customerName}","${email}","${phone}","${product}","${qty}","${total}","${status}","${source}"`;
      });

      const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + headers.concat(rows).join("\n");
      const link = document.createElement("a");
      link.href = encodeURI(csvContent);
      link.download = `WIND_${activeTab}_Full_Export.csv`;
      link.click();

    } catch (error) {
      console.error("Critical Export Error:", error);
      alert("حدث خطأ أثناء سحب البيانات الكاملة من السيرفر.");
    } finally {
      setIsExporting(false);
    }
  };

  const getStatusColor = (status) => {
    switch (status?.toLowerCase()) {
      case 'paid': return 'bg-green-100 text-green-700 border-green-200';
      case 'pending': return 'bg-orange-100 text-orange-700 border-orange-200';
      case 'pending_payment': return 'bg-blue-100 text-blue-700 border-blue-200';
      case 'refunded': return 'bg-red-100 text-red-700 border-red-200';
      case 'abandoned': return 'bg-gray-100 text-gray-500 border-gray-200'; 
      default: return 'bg-gray-100 text-gray-700 border-gray-200';
    }
  };

  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentOrders = filteredOrders.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage) || 1;

  const loadMore = () => {
    if (!isLoading && hasMore) {
      fetchOrders(activeTab, true);
    }
  };

  const paginate = (pageNumber) => setCurrentPage(pageNumber);
  // السهم الأخير: لو لسه فيه داتا يحمّل الصفحة الجاية (10 طلبات) وينقل لها
  const goNext = () => {
    if (currentPage < totalPages) { paginate(currentPage + 1); return; }
    if (isLoading || !hasMore) return;
    pendingPageRef.current = currentPage + 1;
    fetchOrders(activeTab, true).finally(() => setTimeout(() => { pendingPageRef.current = null; }, 400));
  };

  return (
    <div className="min-h-screen bg-[#f4f6f8] p-4 sm:p-8 font-sans text-[#202223]" dir="rtl">
      <div className="max-w-7xl mx-auto">
        
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ShoppingBag className="text-[#008060]" /> جميع الطلبات
          </h1>
          <div className="flex flex-wrap items-center gap-3">
            <TestModeToggle />
            <span className="text-xs font-bold text-gray-500 bg-white px-4 py-2 rounded-xl border border-gray-200 shadow-sm hidden sm:block">
              إجمالي المعروض: <span className="text-[#008060] font-bold">{filteredOrders.length}</span> طلب
            </span>
            <button
              onClick={refreshList}
              disabled={isLoading}
              title={fetchedAt ? `آخر تحديث ${new Date(fetchedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' })}` : 'تحديث'}
              className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-gray-50 transition-all disabled:opacity-50"
            >
              ↻ تحديث
            </button>
            {fetchedAt ? (
              <span className="text-xs font-bold text-gray-500 whitespace-nowrap">
                آخر تحديث: <span dir="ltr">{new Date(fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' })}</span>
              </span>
            ) : null}
            <a
              href="/admin/orders/new"
              className="bg-[#008060] text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-[#006e52] transition-all"
            >
              + طلب جديد
            </a>
            <button 
              onClick={exportOrdersToExcel} 
              disabled={isExporting}
              className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-gray-50 transition-all disabled:opacity-50"
            >
              {isExporting ? <span className="animate-spin h-4 w-4 border-2 border-gray-700 border-t-transparent rounded-full"></span> : <Download size={16} />}
              {isExporting ? 'جاري السحب...' : 'تصدير الطلبات'}
            </button>
            {hasMore && (activeTab === 'wind' || activeTab === 'abandoned' || isArchiveVisible) && (
              <button 
                onClick={loadMore}
                disabled={isLoading}
                className="bg-[#008060] text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-[#006e52] transition-all disabled:opacity-50"
              >
                {isLoading ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span> : <Download size={16} />}
                تحميل المزيد
              </button>
            )}
          </div>
        </div>

        {/* أزرار التنقل بين التابات */}
        <div className="flex gap-2 sm:gap-6 mb-6 border-b border-gray-200 overflow-x-auto scrollbar-hide">
          <button onClick={() => handleTabChange('wind')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'wind' ? 'border-b-2 border-[#008060] text-[#008060]' : 'text-gray-400 hover:text-gray-600'}`}>
            <Monitor size={16}/> طلبات موقع WIND
          </button>
          <button onClick={() => handleTabChange('abandoned')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'abandoned' ? 'border-b-2 text-red-600 border-red-600' : 'text-gray-400 hover:text-gray-600'}`}>
            <Archive size={16}/> سلات متروكة
          </button>
          <button onClick={() => handleTabChange('shopify')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'shopify' ? 'border-b-2 border-[#008060] text-[#008060]' : 'text-gray-400 hover:text-gray-600'}`}>
            <Archive size={16}/> أرشيف شوبيفاي
          </button>
          <button onClick={() => handleTabChange('all')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'all' ? 'border-b-2 border-[#008060] text-[#008060]' : 'text-gray-400 hover:text-gray-600'}`}>
            <Layers size={16}/> كل الطلبات
          </button>
        </div>

        {activeTab !== 'abandoned' && (
          <div className="flex gap-2 mb-4 overflow-x-auto scrollbar-hide" role="tablist" aria-label="فلتر الحالة">
            {[['all', 'الكل'], ['unfulfilled', 'لم يتم التجهيز'], ['unpaid', 'غير مدفوع'], ['open', 'مفتوح'], ['archived', 'مؤرشف']].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${statusFilter === key ? 'bg-[#303030] text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="bg-white rounded-3xl border border-gray-200 shadow-sm overflow-hidden">
          {((activeTab === 'shopify' || activeTab === 'all') && !isArchiveVisible) ? (
            <div className="p-24 text-center bg-gray-50/20 animate-in fade-in zoom-in duration-500">
              <div className="w-20 h-20 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <Archive size={40} className="text-gray-300" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">أرشيف الطلبات الضخم</h3>
              <p className="text-sm text-gray-400 mb-8 max-w-sm mx-auto leading-relaxed">
                تم إيقاف التحميل التلقائي لهذا القسم لتوفير قراءات الفايربيز. اضغط للسحب اليدوي بنظام 20 بـ 20.
              </p>
              <button 
                type="button"
                onClick={() => setIsArchiveVisible(true)}
                className="bg-[#008060] text-white px-10 py-4 rounded-2xl font-bold shadow-lg hover:bg-[#006e52] transition-all transform hover:scale-105 active:scale-95"
              >
                إظهار البيانات الآن
              </button>
            </div>
          ) : (
            <>
              <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row gap-4 bg-gray-50/50">
                <div className="relative flex-1">
                  <Search className="absolute right-4 top-3.5 text-gray-400" size={18} />
                  <input 
                    type="text" 
                    placeholder="ابحث برقم الطلب، أو الهاتف..." 
                    value={search} 
                    onChange={(e) => setSearch(e.target.value)} 
                    className="w-full pr-12 pl-4 py-3 bg-white border border-gray-200 rounded-xl text-sm outline-none focus:border-[#008060] transition-all shadow-sm" 
                  />
                </div>
                <div className="flex items-center gap-2">
                  {selectedOrders.length > 0 && (
                    <button 
                      onClick={() => setShowDeleteModal(true)}
                      className="flex items-center justify-center gap-2 px-6 py-3 bg-red-500 text-white rounded-xl text-sm font-bold hover:bg-red-600 transition-all shadow-sm"
                    >
                      <Trash2 size={16} /> حذف ({selectedOrders.length})
                    </button>
                  )}
                  <button className="flex items-center justify-center gap-2 px-6 py-3 bg-white border border-gray-300 rounded-xl text-sm font-bold hover:bg-gray-50 transition-all shadow-sm">
                    <Filter size={16} /> فلاتر
                  </button>
                </div>
              </div>

              {(() => {
                const rows = currentOrders.map((order) => {
                  const isWind = order.data_source === 'WIND_Web';
                  const rawName = String(order.Name || order.id || '');
                  const orderLink = isWind ? rawName : rawName.replace('#', '');
                  const items = Array.isArray(order.lineItems) ? order.lineItems : [];
                  const pieces = items.length
                    ? items.reduce((sum, item) => {
                        const qty = Number(item.quantity ?? item.qty);
                        return sum + (Number.isFinite(qty) && qty > 0 ? qty : 1);
                      }, 0)
                    : (Number(order['Lineitem quantity']) || 1);
                  const total = Number(String(order.Total ?? 0).replace(/,/g, '').replace(/[^\d.-]/g, '')) || 0;
                  const created = String(order['Created at'] || '');
                  const fulfillment = normalizeFulfillment(order['Fulfillment Status'] || order.fulfillment_status || order.Fulfillment) || 'unfulfilled';
                  const pay = paymentBadge(order['Financial Status'], order['Payment Method']);
                  const fulOpt = FULFILLMENT_OPTIONS.find((o) => o.value === fulfillment);
                  return { order, orderLink, pieces, total, created, fulfillment, pay, fulOpt, isWind };
                });
                const statusSelect = (r) => (
                  <select
                    value={r.fulfillment}
                    onChange={(e) => changeFulfillment(r.order, e.target.value)}
                    disabled={savingId === r.order.id}
                    aria-label="تغيير حالة الطلب"
                    onClick={(e) => e.stopPropagation()}
                    className={`text-[12px] font-bold rounded-full px-2.5 py-1 border-0 cursor-pointer disabled:opacity-50 ${FULFILLMENT_BADGE[r.fulfillment]}`}
                  >
                    {FULFILLMENT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                );
                const paySelect = (r) => canEditPayment(r.order) ? (
                  <select
                    value={String(r.order['Financial Status'] || '').toLowerCase()}
                    onChange={(e) => changePayment(r.order, e.target.value)}
                    disabled={savingId === r.order.id}
                    aria-label="تغيير حالة الدفع"
                    onClick={(e) => e.stopPropagation()}
                    className={`text-[12px] font-bold rounded-full px-2.5 py-1 border-0 cursor-pointer disabled:opacity-50 ${PAYMENT_TONE[r.pay.tone]}`}
                  >
                    {PAYMENT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{paymentOptionLabel(o.value, r.order['Payment Method'])}</option>
                    ))}
                  </select>
                ) : (
                  <span className={`px-2.5 py-1 rounded-full text-[12px] font-bold ${PAYMENT_TONE[r.pay.tone]}`}>{r.pay.label}</span>
                );
                const hrefOf = (r) => `/admin/orders/${encodeURIComponent(r.orderLink)}`;
                // ضغطة عادية على أي مكان فاضي في الصف تفتح الطلب؛ الروابط الحقيقية داخل الخلايا
                // بتدّي right-click / فتح في تاب جديد.
                const open = (r, e) => {
                  if (e?.target?.closest?.('a,select,input,button,option')) return;
                  router.push(hrefOf(r));
                };
                const toggle = (id, checked) => setSelectedOrders((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
                if (isLoading && currentOrders.length === 0) {
                  return <div className="text-center py-20 text-[#008060] font-bold animate-pulse">جاري سحب الداتا...</div>;
                }
                if (currentOrders.length === 0) {
                  return (
                    <div className="text-center py-24 text-gray-400">
                      <Archive size={40} className="mx-auto mb-3 opacity-20"/>
                      <p className="font-bold">لا توجد طلبات في هذا القسم</p>
                    </div>
                  );
                }
                return (
                  <>
                    {/* سطح المكتب: جدول بنمط شوبيفاي */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-right border-collapse min-w-[900px]">
                        <thead>
                          <tr className="bg-[#f7f7f7] border-b border-gray-200 text-xs font-semibold text-[#616161]">
                            <th className="px-4 py-3 w-10 text-center">
                              <input
                                type="checkbox"
                                className="w-4 h-4 accent-[#303030] rounded cursor-pointer"
                                checked={currentOrders.length > 0 && selectedOrders.length === currentOrders.length}
                                onChange={(e) => {
                                  if (e.target.checked) setSelectedOrders(currentOrders.map((o) => o.id));
                                  else setSelectedOrders([]);
                                }}
                              />
                            </th>
                            <th className="px-3 py-3">الطلب</th>
                            <th className="px-3 py-3">التاريخ</th>
                            <th className="px-3 py-3">العميل</th>
                            <th className="px-3 py-3">القناة</th>
                            <th className="px-3 py-3">الإجمالي</th>
                            <th className="px-3 py-3">حالة الدفع</th>
                            <th className="px-3 py-3">حالة التجهيز</th>
                            <th className="px-3 py-3">العناصر</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {rows.map((r) => (
                            <tr key={r.order.id} className="hover:bg-[#fafafa] cursor-pointer" onClick={(e) => open(r, e)}>
                              <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  className="w-4 h-4 accent-[#303030] rounded cursor-pointer"
                                  checked={selectedOrders.includes(r.order.id)}
                                  onChange={(e) => toggle(r.order.id, e.target.checked)}
                                />
                              </td>
                              <td className="p-0 text-sm font-bold text-[#303030]"><Link href={hrefOf(r)} className="block px-3 py-3">
                                <span className="flex items-center gap-2">
                                  <span>{orderDisplayLabel(r.order)}</span>
                                  {r.order.isTest ? (
                                    <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[12px] font-bold text-amber-800">تجربة</span>
                                  ) : null}
                                  {r.order.customerHidden === true ? (
                                    <span className="rounded-md bg-slate-200 px-1.5 py-0.5 text-[12px] font-bold text-slate-700">مخفي عند العميل</span>
                                  ) : null}
                                </span>
                              </Link></td>
                              <td className="p-0 text-xs text-[#616161]" dir="ltr" style={{ textAlign: 'right' }}><Link href={hrefOf(r)} className="block px-3 py-3">{r.created.slice(0, 16)}</Link></td>
                              <td className="p-0 text-sm text-[#303030]"><Link href={hrefOf(r)} className="block px-3 py-3">{r.order['Billing Name'] || 'عميل مجهول'}</Link></td>
                              <td className="p-0 text-xs text-[#616161]"><Link href={hrefOf(r)} className="block px-3 py-3">{r.isWind ? 'متجر WIND' : 'شوبيفاي'}</Link></td>
                              <td className="p-0 text-sm font-semibold text-[#303030]"><Link href={hrefOf(r)} className="block px-3 py-3">{r.total.toLocaleString('en-EG')} EGP</Link></td>
                              <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>{paySelect(r)}</td>
                              <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>{statusSelect(r)}</td>
                              <td className="p-0 text-xs text-[#616161]"><Link href={hrefOf(r)} className="block px-3 py-3">{r.pieces} عنصر</Link></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* الموبايل: كروت */}
                    <div className="md:hidden divide-y divide-gray-100">
                      {rows.map((r) => (
                        <div
                          key={r.order.id}
                          onClick={(e) => open(r, e)}
                          className="flex items-stretch gap-3 px-4 py-4 bg-white active:bg-[#f1f1f1] cursor-pointer"
                        >
                          <div
                            className="shrink-0 -mx-2 px-2 flex items-start pt-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              aria-label="تحديد الطلب"
                              className="w-5 h-5 accent-[#303030] rounded cursor-pointer"
                              checked={selectedOrders.includes(r.order.id)}
                              onChange={(e) => toggle(r.order.id, e.target.checked)}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <Link href={hrefOf(r)} className="block">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 text-[15px] font-bold text-[#303030] leading-tight">
                                  <span>{orderDisplayLabel(r.order)}</span>
                                  {r.order.isTest ? (
                                    <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[12px] font-bold text-amber-800">تجربة</span>
                                  ) : null}
                                  {r.order.customerHidden === true ? (
                                    <span className="rounded-md bg-slate-200 px-1.5 py-0.5 text-[12px] font-bold text-slate-700">مخفي عند العميل</span>
                                  ) : null}
                                </div>
                                <div className="text-[13px] text-[#303030] mt-1 truncate">{r.order['Billing Name'] || 'عميل مجهول'}</div>
                              </div>
                              <div className="text-[15px] font-semibold text-[#303030] whitespace-nowrap leading-tight" dir="ltr">{r.total.toLocaleString('en-EG')} EGP</div>
                            </div>
                            <div className="flex items-center justify-between gap-3 mt-1.5">
                              <div className="text-xs text-[#616161]">
                                <span dir="ltr">{r.created.slice(0, 10)}</span>
                                <span className="mx-1.5">·</span>
                                <span>{r.pieces} عنصر</span>
                              </div>
                              <ChevronLeft size={16} className="text-[#8a8a8a] shrink-0" />
                            </div>
                            </Link>
                            <div className="flex flex-wrap items-center gap-1.5 mt-2.5" onClick={(e) => e.stopPropagation()}>
                              {paySelect(r)}
                              {statusSelect(r)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}

              {filteredOrders.length > 0 && (
                <div className="p-4 sm:p-6 bg-white border-t border-gray-100 flex flex-col sm:flex-row justify-between items-center gap-4">
                  <p className="text-xs font-bold text-gray-500">
                    صفحة <span className="text-black">{currentPage}</span> من اصل <span className="text-black">{totalPages}</span>
                  </p>
                  <div className="flex items-center gap-2">
                    <button onClick={() => paginate(currentPage - 1)} disabled={currentPage === 1} className="p-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-30 transition-all"><ChevronRight size={18} /></button>
                    <button onClick={goNext} disabled={isLoading || (currentPage >= totalPages && !hasMore)} className="p-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-30 transition-all"><ChevronLeft size={18} /></button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {showDeleteModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm slide-down">
            <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl relative">
              <button onClick={() => setShowDeleteModal(false)} className="absolute top-4 left-4 p-2 bg-gray-50 hover:bg-gray-100 rounded-full text-gray-500"><X size={16} /></button>
              <div className="w-14 h-14 bg-red-50 text-red-500 rounded-full flex items-center justify-center mb-5 mx-auto"><AlertTriangle size={28} /></div>
              <h3 className="text-xl font-bold text-center text-gray-900 mb-2">تأكيد الحذف</h3>
              <p className="text-sm text-gray-500 text-center mb-6">هل أنت متأكد من حذف ({selectedOrders.length}) طلب نهائياً؟</p>
              <div className="flex gap-3">
                <button onClick={() => setShowDeleteModal(false)} className="flex-1 py-3 bg-gray-100 text-gray-800 font-bold rounded-xl">إلغاء</button>
                <button onClick={handleDeleteSelected} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-xl flex items-center justify-center gap-2">
                  {isDeleting ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span> : 'نعم، احذف'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}