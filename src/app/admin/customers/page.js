"use client";

import React, { useState, useEffect, useRef } from 'react';
import { adminFetch } from "@/lib/adminFetch";
import { useRouter } from 'next/navigation';
import { Users, Target, Search, Trash2, AlertTriangle, X, ChevronLeft, ChevronRight, Mail, ShoppingCart, Download, Crown, UserMinus, Monitor, Archive, Layers } from '@/components/icons-extra';
// 🔥 1. استدعاء SWR
import useSWR from 'swr';
import CustomerOrderLinks from '@/components/admin/CustomerOrderLinks';
import { accountCreatedAtDisplay } from "@/lib/accountCreatedAtDisplay";
// تأكيد كتابة معرّف العميل: نفس قواعد المطابقة على السيرفر، بلا حروف في التليفون.
import { confirmMatchesIdentifier } from "@/lib/customerDeleteConfirm";
// توجيه الحذف: اختيار واحد = مسار المستند الواحد، واتنين+ = الحذف العام.
import { deleteModeForSelection, singleDeleteRequest, singleDeleteTarget } from "@/lib/adminCustomerDeleteFlow";
import { CUSTOMER_SOURCE_OPTIONS, customerSourceDisplay, effectiveCustomerSource } from "@/lib/customerSource";

export const dynamic = 'force-dynamic';

// تصحيح البيانات القديمة صار على السيرفر (حساب الخدمة): القراءة والكتابة
// على Customers كانت من المتصفح، وهي مرفوضة لأي موظف بعد قفل القواعد.
const fixOldData = async () => {
  try {
    const res = await adminFetch("/api/admin/customers/backfill", { method: "POST" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body?.success) throw new Error(body?.error || "backfill_failed");
    const count = Number(body.updated || 0);
    if (count > 0) {
      alert(`تم تحديث ${count} عميل قديم بنجاح!`);
      window.location.reload();
    } else {
      alert("كل البيانات محدثة بالفعل ولا تحتاج لإصلاح.");
    }
  } catch (error) {
    console.error("WIND Error: customers backfill failed", error);
    alert("تعذر تصحيح البيانات. حاول تاني.");
  }
};

const segmentsList = [
  { id: 'all', label: 'كل العملاء', icon: <Users size={16} /> },
  { id: 'Purchased_Once', label: 'اشتروا مرة واحدة', icon: <ShoppingCart size={16} /> },
  { id: 'Email_Subscriber', label: 'المشتركين', icon: <Mail size={16} /> },
  { id: 'Abandoned_Checkout', label: 'تركوا السلة', icon: <UserMinus size={16} /> },
  { id: 'VIP_Customer', label: 'اشتروا أكثر من مرة', icon: <Crown size={16} /> },
  { id: 'Potential_Customer', label: 'لم يشتروا بعد', icon: <Target size={16} /> },
];

export default function CustomersPage() {
  const router = useRouter();

  const [activeSegment, setActiveSegment] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('all'); 
  const [search, setSearch] = useState("");
  
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 20;
  const fetchLimit = 20;
  
  // 🔥 إدارة حالة "تحميل المزيد" محلياً لأن SWR بيدير السحبة الأولى فقط
  const [additionalCustomers, setAdditionalCustomers] = useState([]);
  // إزاحة الصفحة التالية في الـ API (بدل مؤشر مستند Firestore).
  const nextOffsetRef = useRef(0);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  
  const [selectedCustomers, setSelectedCustomers] = useState([]);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // 🗑️ حذف مستند عميل واحد: { id, identifier, name, orders } أو null.
  // غير الحذف العام: ده بيمسح مستند العميل فقط والطلبات تفضل زي ما هي.
  const [singleDelete, setSingleDelete] = useState(null);
  const [singleConfirmText, setSingleConfirmText] = useState('');
  const [isDeletingOne, setIsDeletingOne] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isArchiveVisible, setIsArchiveVisible] = useState(true);
  const [orphanEmail, setOrphanEmail] = useState('');
  const [showOrphanModal, setShowOrphanModal] = useState(false);
  // تنبيه داخل الصفحة بدل alert/confirm الأصليين: المتصفحات المدمجة
  // ممكن تحجبهم أو تقفلهم تلقائياً فالحذف ما يحصلش من غير أي رسالة.
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 8000);
  };

  // ==========================================
  // 🔥 2. دالة الجلب الأساسية لـ SWR
  // ==========================================
  const fetcher = async (tabKey) => {
    // tabKey سيكون عبارة عن مصفوفة ['customers', 'wind'] مثلاً
    const tabSource = tabKey[1];

    // القائمة تأتي من API السيرفر (/api/admin/customers) — قراءة المتصفح
    // المباشرة مرفوضة للموظفين في قواعد Firestore (للمالك فقط).
    const res = await adminFetch(
      `/api/admin/customers?tab=${encodeURIComponent(tabSource)}&limit=${fetchLimit}&offset=0`,
    );
    const body = await res.json();
    if (!res.ok || !body?.success) {
      throw new Error(body?.error || "customers_list_failed");
    }
    const customersDocs = Array.isArray(body.customers) ? body.customers : [];
    const customersMap = new Map();

    customersDocs.forEach(data => {
      const email = (data.Email || data.email || '').toLowerCase().trim();
      const rawPhone = data.Phone || data['Default Address Phone'] || '';
      const cleanPhone = String(rawPhone).replace(/[^0-9]/g, '');
      const uniqueId = email || cleanPhone || data.id;

      customersMap.set(uniqueId, {
        ...data,
        id: data.id,
        displayId: uniqueId,
        'Calculated Orders': 0,
        'Calculated Spent': 0,
        hasAbandoned: data.hasAbandoned || false, 
        originalSegments: data.segments || [],
        data_source: data.data_source || 'Shopify_Import'
      });
    });

    const parsedArray = Array.from(customersMap.values()).map(customer => {
      const segments = ['all'];
      if (customer.Email) segments.push('Email_Subscriber');
      
      const totalOrders = customer['Total Orders'] || 0;
      const totalSpent = customer['Total Spent'] || 0;
      const dbSegments = customer.segments || []; 
      
      if (Number(totalOrders) === 0) {
        segments.push('Potential_Customer');
        if (customer.hasAbandoned === true || dbSegments.includes('Abandoned_Checkout')) {
          segments.push('Abandoned_Checkout');
        }
      } else if (Number(totalOrders) === 1) {
        segments.push('Purchased_Once');
      } else if (Number(totalOrders) > 1) {
        segments.push('VIP_Customer');
        segments.push('Purchased_Once');
      }

      return { ...customer, segments, 'Total Orders': totalOrders, 'Total Spent': totalSpent };
    });

    // تحديث حالة Pagination
    nextOffsetRef.current = body.nextOffset ?? customersDocs.length;
    setHasMore(body.hasMore === true);
    
    return parsedArray;
  };

  // ==========================================
  // 🔥 3. تشغيل SWR مع مفتاح ديناميكي
  // ==========================================
  // المفتاح يتغير بتغير التاب، مما يعني أن لكل تاب "كاش" مستقل به!
  // لا نسحب إذا كان الأرشيف مخفياً (حماية للتابات الثقيلة)
  const shouldFetch = isArchiveVisible || activeTab === 'wind';
  const { data: swrCustomers, isLoading: isSwrLoading } = useSWR(
    shouldFetch ? ['customers', activeTab] : null, 
    fetcher
  );

  // دمج العملاء المسحوبين بواسطة SWR مع العملاء الإضافيين (loadMore)
  const allRawCustomers = [...(swrCustomers || []), ...additionalCustomers];

  // ==========================================
  // 🔥 4. تحميل المزيد (دالة يدوية تتخطى SWR)
  // ==========================================
  const loadMoreCustomers = async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    
    try {
      const offset = nextOffsetRef.current || 0;
      const res = await adminFetch(
        `/api/admin/customers?tab=${encodeURIComponent(activeTab)}&limit=${fetchLimit}&offset=${offset}`,
      );
      const body = await res.json();
      if (!res.ok || !body?.success) {
        throw new Error(body?.error || "customers_list_failed");
      }
      const newCustomers = (Array.isArray(body.customers) ? body.customers : []).map(data => {
        const totalOrders = Number(data['Total Orders'] || 0);
        const dbSegments = data.segments || [];

        const segments = ['all'];
        if (data.Email) segments.push('Email_Subscriber');
        if (totalOrders === 0) {
          segments.push('Potential_Customer');
          if (data.hasAbandoned === true || dbSegments.includes('Abandoned_Checkout')) {
            segments.push('Abandoned_Checkout');
          }
        } else if (totalOrders === 1) {
          segments.push('Purchased_Once');
        } else if (totalOrders > 1) {
          segments.push('VIP_Customer');
          segments.push('Purchased_Once');
        }

        return {
          ...data,
          id: data.id,
          segments,
          'Total Orders': totalOrders,
          'Total Spent': data['Total Spent'] || 0,
          data_source: data.data_source || 'Shopify_Import'
        };
      });

      setAdditionalCustomers(prev => [...prev, ...newCustomers]);
      nextOffsetRef.current = body.nextOffset ?? (offset + newCustomers.length);
      setHasMore(body.hasMore === true);

    } catch (err) {
      console.error("Error loading more customers:", err);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    setSearch("");
    setActiveSegment("all");
    setSelectedCustomers([]);
    setAdditionalCustomers([]); // تصفير الإضافيات عند تغيير التاب
    nextOffsetRef.current = 0;
    setHasMore(true); 
    
    if (tab === 'wind') {
      setIsArchiveVisible(true);
    } else {
      setIsArchiveVisible(false);
    }
  };

  // ==========================================
  // 🔥 5. الفلترة المحلية (Local Filtering)
  // ==========================================
  const filteredCustomers = React.useMemo(() => {
    if (!allRawCustomers.length) return [];
    
    let result = [...allRawCustomers];

    if (activeSegment !== 'all') {
      result = result.filter(c => c.segments && c.segments.includes(activeSegment));
    }

    if (sourceFilter !== 'all') {
      result = result.filter(c => effectiveCustomerSource(c) === sourceFilter);
    }

    if (search) {
      result = result.filter(c => 
        (c.Email||'').toLowerCase().includes(search.toLowerCase()) || 
        (c['First Name']||'').toLowerCase().includes(search.toLowerCase()) ||
        (c.Phone||'').includes(search)
      );
    }

    result.sort((a, b) => {
      const dateA = a.last_active ? new Date(a.last_active).getTime() : 0;
      const dateB = b.last_active ? new Date(b.last_active).getTime() : 0;
      return dateB - dateA; 
    });

    return result;
  }, [allRawCustomers, activeSegment, sourceFilter, search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filteredCustomers.length]);


  // ==========================================
  // باقي الدوال (حذف، تصدير، الخ)
  // ==========================================
  // حذف كامل للمشتركين (من تبويب «المشتركين»): يمسح العميل وتسجيل
  // اشتراكه من السيرفر، فيرجع له البوب أب/اللعبة ويقدر يسجل من جديد
  // ويأخذ الخصم كعميل جديد. من عنده طلبات لا يُحذف من هنا.
  const handleDeleteSubscribers = async () => {
    setIsDeleting(true);
    try {
      const res = await adminFetch('/api/admin/customers/delete-subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerIds: selectedCustomers,
          selections: selectedCustomers.map((id) => {
            const c = allRawCustomers.find((x) => x.id === id) || {};
            return { id, email: c.Email || c.email || '', phone: c.Phone || c.phone || '' };
          }),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || 'delete failed');
      const deletedIds = body.deleted || [];
      setAdditionalCustomers(prev => prev.filter(c => !deletedIds.includes(c.id)));
      // Keep skipped (e.g. has orders) selected so nothing silently vanishes.
      setSelectedCustomers((body.skipped || []).map(x => x.id));
      setShowDeleteModal(false);
      const skippedOrders = (body.skipped || []).filter(x => x.reason === 'has_orders').length;
      showToast(skippedOrders
        ? `تم حذف (${deletedIds.length}) مشترك نهائياً. ولم يُحذف (${skippedOrders}) لأن عندهم طلبات سابقة.`
        : `تم حذف (${deletedIds.length}) مشترك نهائياً، ويقدر يسجل من جديد كعميل جديد.`,
        skippedOrders ? 'error' : 'success');
    } catch (error) {
      console.error('WIND Error: Subscriber delete failed', error);
      showToast('حدث خطأ أثناء حذف المشتركين', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // تنظيف اشتراك يتيم: تسجيل اشتراك بلا عميل في القائمة (اتمسح العميل
  // قبل كده) — حذف نهائي بالإيميل فيرجع له البوب أب/اللعبة.
  const handlePurgeOrphan = () => {
    const email = orphanEmail.toLowerCase().trim();
    if (!email.includes('@')) return showToast('اكتب بريداً إلكترونياً صحيحاً', 'error');
    setOrphanEmail(email);
    setShowOrphanModal(true);
  };

  const confirmPurgeOrphan = async () => {
    const email = orphanEmail.toLowerCase().trim();
    setIsDeleting(true);
    try {
      const res = await adminFetch('/api/admin/customers/delete-subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emails: [email] }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || 'delete failed');
      setOrphanEmail('');
      setShowOrphanModal(false);
      showToast(`تم حذف تسجيل اشتراك ${email} نهائياً، ويقدر يسجل من جديد كعميل جديد.`);
    } catch (error) {
      console.error('WIND Error: Orphan subscriber purge failed', error);
      showToast('حدث خطأ أثناء حذف تسجيل الاشتراك، حاول مرة أخرى', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // 🧾 تعبئة مستندات العملاء الناقصة (مالك فقط): معاينة أولًا، وبعدها تأكيد.
  const [backfill, setBackfill] = useState({ stage: 'idle', plan: null, busy: false, result: null });

  const openBackfillPreview = async () => {
    setBackfill({ stage: 'loading', plan: null, busy: true, result: null });
    try {
      const res = await adminFetch('/api/admin/customers/accounts-backfill');
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) throw new Error(body?.error || 'preview_failed');
      setBackfill({ stage: 'preview', plan: body, busy: false, result: null });
    } catch (error) {
      console.error('WIND Error: customers backfill preview failed', error);
      setBackfill({ stage: 'idle', plan: null, busy: false, result: null });
      showToast('تعذّر حساب عدد الحسابات الناقصة، حاول مرة أخرى', 'error');
    }
  };

  const confirmBackfill = async () => {
    setBackfill((prev) => ({ ...prev, busy: true }));
    try {
      const res = await adminFetch('/api/admin/customers/accounts-backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'BACKFILL_CUSTOMERS' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) throw new Error(body?.error || 'apply_failed');
      setBackfill({ stage: 'done', plan: null, busy: false, result: body });
      showToast(`تم إنشاء ${body.created} مستند عميل.`, 'success');
    } catch (error) {
      console.error('WIND Error: customers backfill apply failed', error);
      setBackfill((prev) => ({ ...prev, busy: false }));
      showToast('تعذّر إنشاء مستندات العملاء، حاول مرة أخرى', 'error');
    }
  };

  const handleDeleteSelected = async () => {
    if (activeSegment === 'Email_Subscriber') return handleDeleteSubscribers();
    // بلا اختيار: رسالة في الصفحة، وبلا أي نداء للسيرفر (كان بيروح وياخد
    // «لم يتم اختيار عملاء» من غير ما المستخدم يفهم ليه).
    if (!selectedCustomers.length) {
      showToast('اختار عميل واحد على الأقل الأول.', 'error');
      return;
    }
    setIsDeleting(true);
    try {
      // الحذف على السيرفر (حساب الخدمة، للمالك فقط): التحقق من الطلبات
      // وحذف المسودات ومستند العميل في عملية واحدة. نفس القاعدة: عميل
      // عنده طلب حقيقي لا يُحذف، والذي تعذّر جلب طلباته يُتخطى.
      const res = await adminFetch("/api/admin/customers/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedCustomers }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result?.success) throw new Error(result?.error || "bulk_delete_failed");

      const deletable = Array.isArray(result.deletedIds) ? result.deletedIds : [];
      const skipped = Array.isArray(result.skipped) ? result.skipped : [];

      // حذف العميل من أي تبويب لازم يمسح تسجيل اشتراكه كمان، وإلا
      // يفضل الاشتراك يتيماً واللعبة/البوب أب ما يرجعوش له.
      const purgeEmails = allRawCustomers
        .filter((c) => deletable.includes(c.id))
        .map((c) => (c.Email || c.email || '').toLowerCase().trim())
        .filter((e) => e.includes('@'));
      let purgeFailed = false;
      if (purgeEmails.length) {
        try {
          const purgeRes = await adminFetch('/api/admin/customers/delete-subscribers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emails: purgeEmails }),
          });
          const purgeBody = await purgeRes.json().catch(() => ({}));
          if (!purgeRes.ok || !purgeBody.success) purgeFailed = true;
        } catch {
          purgeFailed = true;
        }
      }

      // حذف محلي سريع للبيانات لتجنب استدعاء SWR مرة أخرى
      setAdditionalCustomers(prev => prev.filter(c => !deletable.includes(c.id)));
      setSelectedCustomers(skipped.map(x => x.id));
      setShowDeleteModal(false);

      const skippedOrders = skipped.filter(x => x.reason === 'has_orders').length;
      const skippedUnknown = skipped.filter(x => x.reason === 'orders_unknown').length;
      const skippedParts = [];
      if (skippedOrders) skippedParts.push(`${skippedOrders} لأن عندهم طلبات سابقة`);
      if (skippedUnknown) skippedParts.push(`${skippedUnknown} لتعذر التحقق من طلباتهم`);
      const skippedText = skippedParts.length ? ` ولم يُحذف ${skippedParts.join('، و')}.` : '';

      if (!deletable.length) {
        showToast(`لم يُحذف أي عميل:${skippedText || ' لم يتم اختيار عملاء.'}`, 'error');
      } else if (purgeFailed) {
        showToast(`تم حذف (${deletable.length}) عميل، لكن حذف تسجيل الاشتراك فشل لهذه البريدات: ${purgeEmails.join('، ')}. استخدم حذف الاشتراك بالإيميل من تبويب المشتركين لإعادة المحاولة.`, 'error');
      } else if (skipped.length) {
        showToast(`تم حذف (${deletable.length}) عميل.${skippedText}`, 'error');
      } else {
        showToast(`تم حذف (${deletable.length}) عميل بنجاح`);
      }

    } catch (error) {
      console.error("WIND Error: Batch Customer Delete failed", error);
      showToast("حدث خطأ أثناء الحذف وتحديث الإحصائيات", 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // ==========================================
  // 🗑️ حذف مستند عميل واحد (مستند العميل فقط)
  // ==========================================
  // الطلب لازم يسمّي العميل: بنبعت الإيميل (أو التليفون لو مفيش إيميل)،
  // والسيرفر بيرفض لو المعرّف مش مطابق للمستند أو لو المستند مش وحيد.
  // الطلبات والإحصائيات والشحن وربط جوجل/الرقم مش بتتلمس هنا.
  const openSingleDelete = (customer) => {
    const target = singleDeleteTarget(customer);
    if (!target) {
      showToast('العميل ده بلا إيميل أو تليفون أو معرّف، مينفعش يتأكد حذفه من هنا.', 'error');
      return;
    }
    setSingleConfirmText('');
    setSingleDelete(target);
  };

  // زر الحذف في أعلى الجدول: بيحترم عدد المختارين.
  // اختيار واحد كان بيروح للحذف العام، فكان بيرد «لم يتم اختيار عملاء» أو
  // «عنده طلبات سابقة» بدل ما يحذف مستند العميل. دلوقتي: واحد = مسار
  // المستند الواحد (بكتابة المعرّف)، واتنين+ = الحذف العام زي الأول.
  const openDeleteForSelection = () => {
    // تبويب المشتركين أولًا: الحذف من هنا مسار مختلف — بيمسح العميل وتسجيل
    // اشتراكه (فيرجع له البوب أب/اللعبة) عبر delete-subscribers، مش حذف
    // مستند العميل. اختيار مشترك واحد أو أكتر يفضل على مودال المشتركين.
    if (activeSegment === 'Email_Subscriber') {
      setShowDeleteModal(true);
      return;
    }
    const mode = deleteModeForSelection(selectedCustomers);
    if (mode === 'none') {
      showToast('اختار عميل واحد على الأقل الأول.', 'error');
      return;
    }
    if (mode === 'single') {
      const row = allRawCustomers.find((c) => c.id === selectedCustomers[0]);
      if (!row) {
        showToast('العميل المحدد مش في القائمة المحمّلة — أعد تحميل الصفحة.', 'error');
        return;
      }
      openSingleDelete(row);
      return;
    }
    setShowDeleteModal(true);
  };

  const handleDeleteOne = async () => {
    if (!singleDelete || isDeletingOne) return;
    if (!confirmMatchesIdentifier(singleConfirmText, singleDelete.identifier)) {
      showToast('اكتب إيميل العميل أو تليفونه بالظبط زي ما هو مكتوب.', 'error');
      return;
    }
    setIsDeletingOne(true);
    try {
      const { url, init } = singleDeleteRequest(singleDelete);
      const res = await adminFetch(url, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        const code = body?.error || 'delete_failed';
        const reason = code === 'identifier_mismatch'
          ? 'الإيميل/التليفون مش مطابق لمستند العميل — لم يُحذف شيء.'
          : code === 'ambiguous_customer_documents'
            ? 'فيه أكتر من مستند عميل بنفس الإيميل/التليفون — يحتاج دمج يدوي قبل الحذف.'
            : code === 'owner_only'
              ? 'الحذف للمالك فقط.'
              : code === 'customer_not_found'
                ? 'العميل مش موجود أصلًا.'
                : code === 'duplicate_check_incomplete'
                  ? 'عدد مستندات العملاء أكبر من إن الفحص يتأكد إن المستند وحيد — لم يُحذف شيء.'
                  : code === 'customer_changed'
                    ? 'مستند العميل اتغيّر بعد ما فتحت التأكيد — أعد المحاولة.'
                    : code === 'duplicate_check_failed'
                      ? 'تعذّر فحص مستندات العملاء للتأكد إن المستند وحيد — لم يُحذف شيء.'
                      : `تعذر الحذف (${code}).`;
        showToast(reason, 'error');
        return;
      }
      const removedId = body.customerId || singleDelete.id;
      setAdditionalCustomers(prev => prev.filter(c => c.id !== removedId));
      setSelectedCustomers(prev => prev.filter(id => id !== removedId));
      setSingleDelete(null);
      setSingleConfirmText('');
      showToast(
        `تم حذف مستند العميل (${removedId}). الطلبات (${Number(body.ordersOnDocument || 0)}) باقية زي ما هي وهترجع تتربط لما يسجل من جديد.`,
        'success',
      );
    } catch (error) {
      console.error('WIND Error: single customer delete failed', error);
      showToast('تعذر الاتصال بالسيرفر. لم يُحذف شيء.', 'error');
    } finally {
      setIsDeletingOne(false);
    }
  };

  const exportToExcelForAds = async () => {
    if (isExporting) return;
    setIsExporting(true);

    try {
      // التصدير يسحب العملاء من API السيرفر على دفعات —
      // قراءة المتصفح المباشرة مرفوضة للموظفين في قواعد Firestore.
      let allExportData = [];
      let offset = 0;
      let fetchMore = true;

      while (fetchMore) {
        const res = await adminFetch(
          `/api/admin/customers?tab=${encodeURIComponent(activeTab)}&limit=500&offset=${offset}`,
        );
        const body = await res.json();
        if (!res.ok || !body?.success) {
          throw new Error(body?.error || "customers_list_failed");
        }
        const docsData = Array.isArray(body.customers) ? body.customers : [];

        if (docsData.length === 0) {
          fetchMore = false;
        } else {
          allExportData = [...allExportData, ...docsData.map(d => ({ ...d }))];
          offset = body.nextOffset ?? (offset + docsData.length);
          if (docsData.length < 500) fetchMore = false;
        }
      }

      let exportData = [];
      allExportData.forEach(c => {

      const totalOrders = Number(c['Total Orders'] || 0);
        const dbSegments = c.segments || [];

        let calculatedSegments = ['all'];
        if (c.Email) calculatedSegments.push('Email_Subscriber');

        if (totalOrders === 0) {
          calculatedSegments.push('Potential_Customer');
          if (c.hasAbandoned === true || dbSegments.includes('Abandoned_Checkout')) {
            calculatedSegments.push('Abandoned_Checkout');
          }
        } else if (totalOrders === 1) {
          calculatedSegments.push('Purchased_Once');
        } else if (totalOrders > 1) {
          calculatedSegments.push('VIP_Customer');
          calculatedSegments.push('Purchased_Once');
        }

        if (activeSegment === 'all' || calculatedSegments.includes(activeSegment)) {
          exportData.push({ ...c, calculatedOrderCount: totalOrders, calculatedSegments });
        }
      });

      if (exportData.length === 0) {
        showToast(`لا يوجد عملاء في شريحة (${activeSegment}) لتصديرهم.`, 'error');
        setIsExporting(false);
        return;
      }

      const headers = ["Email,Phone,FirstName,LastName,City,State,Zip,Country,Value,Currency,OrderCount,LastOrderStatus,Source,Tags"];
      const rows = exportData.map(c => {
        const email = (c.Email || c.email || '').toString().trim().toLowerCase();
        const phone = (c.Phone || c['Default Address Phone'] || '').toString().replace(/[^0-9+]/g, '');
        const firstName = c['First Name'] ? c['First Name'].toString().trim() : '';
        const lastName = c['Last Name'] ? c['Last Name'].toString().trim() : '';
        const city = c['Default Address City'] ? c['Default Address City'].toString().trim() : '';
        const state = c['Default Address Province'] ? c['Default Address Province'].toString().trim() : '';
        const zip = c['Default Address Zip'] ? c['Default Address Zip'].toString().trim() : '';
        const country = c['Default Address Country'] ? c['Default Address Country'].toString().trim() : 'EG';
        const value = c['Total Spent'] || 0;
        
        return `"${email}","${phone}","${firstName}","${lastName}","${city}","${state}","${zip}","${country}","${value}","EGP","${c.calculatedOrderCount}","${c.Last_Order_Status || '---'}","${c.data_source || 'Shopify_Import'}","${c.Tags || ''}"`;
      });

      const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + headers.concat(rows).join("\n");
      const link = document.createElement("a");
      link.href = encodeURI(csvContent);
      const fileName = activeTab === 'all' ? activeSegment : `${activeTab}_${activeSegment}`;
      link.download = `WIND_Ads_${fileName}.csv`;
      link.click();

    } catch (error) {
      console.error("Export Error:", error);
      showToast("حدث خطأ أثناء تصدير البيانات", 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentCustomers = filteredCustomers.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredCustomers.length / itemsPerPage) || 1;

  const paginate = (pageNumber) => setCurrentPage(pageNumber);

  return (
    <div className="min-h-screen bg-[#f4f6f8] p-4 sm:p-8 font-sans text-[#202223]" dir="rtl">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
          <h1 className="text-2xl font-bold flex items-center gap-2"><Users className="text-[#008060]" /> إدارة العملاء</h1>
          
        <div className="flex items-center gap-3">
            <button onClick={fixOldData} className="text-[12px] text-gray-400 hover:text-red-500 transition-colors px-2 border-r border-gray-200" title="إصلاح بيانات أرشيف شوبيفاي للظهور في الترتيب">
              تحديث الأرشيف
            </button>
           <button onClick={exportToExcelForAds} disabled={isExporting} className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-gray-50 transition-all disabled:opacity-50">
              {isExporting ? <span className="animate-spin h-4 w-4 border-2 border-gray-700 border-t-transparent rounded-full"></span> : <Download size={16} />}
              {isExporting ? 'جاري السحب...' : 'تصدير'}
            </button>
            <button onClick={openBackfillPreview} className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-gray-50 transition-all">
              تعبئة مستندات العملاء
            </button>
            {/* زر تحميل المزيد يعتمد الآن على isLoadingMore */}
            {(hasMore && (activeTab === 'wind' || isArchiveVisible)) && (
              <button onClick={loadMoreCustomers} disabled={isLoadingMore} className="bg-[#008060] text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-[#006e52] transition-all disabled:opacity-50">
                {isLoadingMore ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span> : <Download size={16} />}
                تحميل المزيد
              </button>
            )}
          </div>
        </div>

        {/* المرحلة ٢: ربط طلب بحساب. يعمل على أول عميل محدَّد في الجدول. */}
        <CustomerOrderLinks customerId={(selectedCustomers && selectedCustomers[0]) || ''} />

        <div className="flex gap-2 sm:gap-6 mb-6 border-b border-gray-200 overflow-x-auto scrollbar-hide">
          <button onClick={() => handleTabChange('all')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'all' ? 'border-b-2 border-[#008060] text-[#008060]' : 'text-gray-400 hover:text-gray-600'}`}>
            <Layers size={16}/> كل العملاء
          </button>
          <button onClick={() => handleTabChange('wind')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'wind' ? 'border-b-2 border-[#008060] text-[#008060]' : 'text-gray-400 hover:text-gray-600'}`}>
            <Monitor size={16}/> عملاء موقع WIND
          </button>
          <button onClick={() => handleTabChange('shopify')} className={`flex items-center gap-2 pb-3 px-2 font-bold text-sm transition-all whitespace-nowrap ${activeTab === 'shopify' ? 'border-b-2 border-[#008060] text-[#008060]' : 'text-gray-400 hover:text-gray-600'}`}>
            <Archive size={16}/> أرشيف شوبيفاي
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="lg:col-span-1 space-y-2">
            <p className="text-xs font-bold text-gray-400 mb-4 px-2 uppercase tracking-widest">الشرائح (Segments)</p>
            {segmentsList.map((seg) => (
              <button key={seg.id} onClick={() => setActiveSegment(seg.id)} className={`w-full flex items-center justify-between p-3.5 rounded-xl transition-all ${activeSegment === seg.id ? 'bg-white shadow-sm border border-gray-200 text-[#008060]' : 'hover:bg-gray-200 text-gray-500'}`}>
                <div className="flex items-center gap-3 font-bold text-sm">{seg.icon} {seg.label}</div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-3 space-y-4">
            {!isArchiveVisible ? (
              <div className="bg-white rounded-3xl p-16 text-center border-2 border-dashed border-gray-200 shadow-sm animate-in fade-in zoom-in duration-500">
                <div className="w-20 h-20 bg-[#008060]/5 rounded-full flex items-center justify-center mx-auto mb-6">
                  <Users size={40} className="text-[#008060]/30" />
                </div>
                <h3 className="text-xl font-bold text-gray-900 mb-2">
                  {activeTab === 'wind' ? 'عملاء موقع WIND' : activeTab === 'shopify' ? 'أرشيف شوبيفاي' : 'كل العملاء'}
                </h3>
                <p className="text-sm text-gray-400 mb-8 max-w-xs mx-auto leading-relaxed">
                  تم إيقاف التحميل التلقائي لتوفير قراءات الفايربيز. اضغط للسحب اليدوي.
                </p>
                <button 
                  type="button"
                  onClick={() => setIsArchiveVisible(true)}
                  className="bg-[#008060] text-white px-10 py-4 rounded-2xl font-bold shadow-lg hover:bg-[#006e52] transition-all transform hover:scale-105 active:scale-95"
                >
                  إظهار العملاء الآن
                </button>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-center bg-gray-50/50 gap-4">
                  <div className="relative flex-1 w-full max-w-md">
                    <Search className="absolute right-4 top-3.5 text-gray-400" size={18} />
                    <input type="text" placeholder="ابحث بالاسم أو الإيميل..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full pr-12 pl-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm outline-none focus:border-[#008060] transition-all" />
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={sourceFilter}
                      onChange={(e) => setSourceFilter(e.target.value)}
                      aria-label="تصفية العملاء حسب المصدر"
                      className="px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-bold text-gray-600 outline-none focus:border-[#008060]"
                    >
                      <option value="all">كل المصادر</option>
                      {CUSTOMER_SOURCE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                    {activeSegment === 'Email_Subscriber' && (
                      <>
                        <input type="email" placeholder="حذف اشتراك بالإيميل..." value={orphanEmail} onChange={(e) => setOrphanEmail(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handlePurgeOrphan(); }} className="px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm outline-none focus:border-red-400" dir="ltr" />
                        <button onClick={handlePurgeOrphan} disabled={isDeleting} className="bg-white border border-red-300 text-red-500 px-3 py-2 rounded-lg text-sm font-bold">حذف نهائي</button>
                      </>
                    )}
                    {selectedCustomers.length > 0 && (
                      <button onClick={openDeleteForSelection} className="bg-red-500 text-white px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-sm">
                        <Trash2 size={16} /> حذف ({selectedCustomers.length})
                      </button>
                    )}
                    <span className="text-xs font-bold text-gray-500 px-3 py-2 bg-white border border-gray-200 rounded-lg">
                      المعروض: {filteredCustomers.length}
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-right">
                    <thead className="bg-white border-b border-gray-100 text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                      <tr>
                        <th className="px-6 py-5 w-12 text-center">
                          <input 
                            type="checkbox" 
                            className="w-4 h-4 accent-[#008060] rounded cursor-pointer"
                            checked={currentCustomers.length > 0 && selectedCustomers.length === currentCustomers.length}
                            onChange={(e) => {
                              if(e.target.checked) setSelectedCustomers(currentCustomers.map(c => c.id));
                              else setSelectedCustomers([]);
                            }}
                          />
                        </th>
                        <th className="px-6 py-5">العميل</th>
                        <th className="px-6 py-5">الإيميل / الهاتف</th>
                        <th className="px-6 py-5 text-center">الطلبات</th>
                        <th className="px-6 py-5">تاريخ إنشاء الحساب</th>
                        <th className="px-6 py-5">الإنفاق</th>
                        <th className="px-6 py-5 w-16 text-center">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {isSwrLoading && currentCustomers.length === 0 ? (
                        <tr><td colSpan="7" className="text-center py-20 text-[#008060] font-bold animate-pulse">جاري سحب الداتا...</td></tr>
                      ) : currentCustomers.length === 0 ? (
                        <tr>
                          <td colSpan="7" className="text-center py-20 text-gray-400">
                            <Archive size={40} className="mx-auto mb-3 opacity-20"/>
                            <p className="font-bold">لا يوجد عملاء هنا</p>
                          </td>
                        </tr>
                      ) : (
                        currentCustomers.map((c) => (
                          // 🔥 تغيير الـ onClick لزرار صريح بدلاً من tr لقتل الـ prefetch
                          <tr key={c.id} className="hover:bg-gray-50/80 transition-all group">
                            <td className="px-6 py-4 text-center">
                              <input 
                                type="checkbox" 
                                className="w-4 h-4 accent-[#008060] rounded cursor-pointer"
                                checked={selectedCustomers.includes(c.id)}
                                onChange={(e) => {
                                  if(e.target.checked) setSelectedCustomers(prev => [...prev, c.id]);
                                  else setSelectedCustomers(prev => prev.filter(id => id !== c.id));
                                }}
                              />
                            </td>
                            <td className="px-6 py-4">
                              <p 
                                onClick={() => router.push(`/admin/customers/${encodeURIComponent(c.id)}`)}
                                className="text-sm font-bold text-[#005bd3] group-hover:underline cursor-pointer"
                              >
                                {c['First Name']} {c['Last Name']}
                              </p>
                              {String(c.data_source || '').startsWith('WIND') && <span className="inline-block mt-1 bg-green-100 text-green-700 text-[12px] px-1.5 py-0.5 rounded font-bold">WIND</span>}
                              {customerSourceDisplay(c).known ? (
                                <span className="inline-block mt-1 mr-1 bg-gray-100 text-gray-600 text-[12px] px-1.5 py-0.5 rounded font-bold">
                                  المصدر: {customerSourceDisplay(c).label}
                                </span>
                              ) : (
                                <span className="inline-block mt-1 mr-1 text-gray-400 text-[12px]">المصدر: {customerSourceDisplay(c).label}</span>
                              )}
                            </td>
                            <td className="px-6 py-4">
                              <p className="text-[12px] font-bold text-gray-600 mb-1">{c.Email || 'بدون إيميل'}</p>
                              <p className="text-[12px] text-gray-500" dir="ltr">{c.Phone || '---'}</p>
                            </td>
                            <td className="px-6 py-4 text-sm font-bold text-center">{c['Total Orders'] || 0}</td>
                            {/* التاريخ كما هو على مستند العميل: بلا اشتقاق من الطلبات. */}
                            <td className={`px-6 py-4 text-[12px] ${accountCreatedAtDisplay(c.accountCreatedAt).ok ? "text-gray-600" : "text-gray-400"}`}>
                              {accountCreatedAtDisplay(c.accountCreatedAt).text}
                            </td>
                            <td className="px-6 py-4 text-sm font-bold text-[#008060]">{c['Total Spent'] || 0} EGP</td>
                            {/* حذف مستند العميل وحده: الطلبات والإحصائيات والشحن مش بتتلمس. */}
                            <td className="px-6 py-4 text-center">
                              <button
                                type="button"
                                onClick={() => openSingleDelete(c)}
                                title="حذف مستند العميل (الطلبات تفضل)"
                                aria-label="حذف مستند العميل"
                                className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                              >
                                <Trash2 size={16} />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {filteredCustomers.length > 0 && (
                  <div className="p-4 sm:p-6 bg-white border-t border-gray-100 flex flex-col sm:flex-row justify-between items-center gap-4">
                    <p className="text-xs font-bold text-gray-500">صفحة {currentPage} من {totalPages}</p>
                    <div className="flex items-center gap-2">
                      <button onClick={() => paginate(currentPage - 1)} disabled={currentPage === 1} className="p-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-30 transition-all"><ChevronRight size={18} /></button>
                      <button onClick={() => paginate(currentPage + 1)} disabled={currentPage === totalPages} className="p-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-30 transition-all"><ChevronLeft size={18} /></button>
                    </div>
                  </div>
                )}
              </div>
            )} 
          </div>
        </div>

        {showDeleteModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm slide-down">
            <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl relative">
              <button onClick={() => setShowDeleteModal(false)} className="absolute top-4 left-4 p-2 bg-gray-50 hover:bg-gray-100 rounded-full text-gray-500"><X size={16} /></button>
              <div className="w-14 h-14 bg-red-50 text-red-500 rounded-full flex items-center justify-center mb-5 mx-auto"><AlertTriangle size={28} /></div>
              <h3 className="text-xl font-bold text-center text-gray-900 mb-2">تأكيد الحذف</h3>
              <p className="text-sm text-gray-500 text-center mb-6">{activeSegment === 'Email_Subscriber'
                ? `حذف كامل: سيتم حذف (${selectedCustomers.length}) مشترك وتسجيل اشتراكهم نهائياً، ويرجع لهم البوب أب/اللعبة ويقدروا يسجلوا من جديد ويأخذوا الخصم كعملاء جدد. من عنده طلبات سابقة لن يُحذف من هنا.`
                : `هل أنت متأكد من حذف (${selectedCustomers.length}) عميل؟ من عنده طلبات سابقة لن يُحذف، وسيُبلغك التنبيه بعددهم.`}</p>
              <div className="flex gap-3">
                <button onClick={() => setShowDeleteModal(false)} disabled={isDeleting} className="flex-1 py-3 bg-gray-100 text-gray-800 font-bold rounded-xl">إلغاء</button>
                <button onClick={handleDeleteSelected} disabled={isDeleting} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-xl flex items-center justify-center gap-2">
                  {isDeleting ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span> : 'نعم، احذف'}
                </button>
              </div>
            </div>
          </div>
        )}

        {singleDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm slide-down">
            <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl relative" role="dialog" aria-modal="true" aria-label="تأكيد حذف مستند العميل">
              <button onClick={() => { setSingleDelete(null); setSingleConfirmText(''); }} disabled={isDeletingOne} className="absolute top-4 left-4 p-2 bg-gray-50 hover:bg-gray-100 rounded-full text-gray-500 disabled:opacity-50"><X size={16} /></button>
              <div className="w-14 h-14 bg-red-50 text-red-500 rounded-full flex items-center justify-center mb-5 mx-auto"><AlertTriangle size={28} /></div>
              <h3 className="text-xl font-bold text-center text-gray-900 mb-2">حذف مستند العميل</h3>
              <p className="text-sm font-bold text-center text-gray-800 mb-3">
                {singleDelete.name} — <span dir="ltr">{singleDelete.identifier}</span>
              </p>
              <div className="bg-red-50/60 border border-red-100 rounded-2xl p-4 text-[13px] leading-relaxed text-gray-700 mb-4 text-right">
                <p className="font-bold text-red-700 mb-2">هيتحذف نهائيًا</p>
                <ul className="list-disc pr-5 space-y-1 mb-3">
                  <li>مستند العميل <span className="font-mono text-[12px]" dir="ltr">{singleDelete.id}</span>: الاسم والتليفون والعنوان وعدّادات الطلبات/الإنفاق على المستند.</li>
                </ul>
                <p className="font-bold text-[#008060] mb-2">ومش هيتغيّر حاجة تانية</p>
                <ul className="list-disc pr-5 space-y-1">
                  <li>الطلبات ({singleDelete.orders}) هتفضل زي ما هي وترجع تتربط لما يسجل من جديد.</li>
                  <li>الإحصائيات (counters) وقائمة الشحن/بوسطة مش بتتلمس.</li>
                  <li>ربط جوجل/الرقم وجلسات الحساب مش بتتلمس.</li>
                </ul>
              </div>
              <label className="block text-[12px] font-bold text-gray-600 mb-2">
                اكتب <span dir="ltr" className="font-mono">{singleDelete.identifier}</span> للتأكيد
              </label>
              <input
                type="text"
                value={singleConfirmText}
                onChange={(e) => setSingleConfirmText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleDeleteOne(); }}
                dir="ltr"
                autoFocus
                placeholder={singleDelete.identifier}
                className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm outline-none focus:border-red-400 mb-4"
              />
              <div className="flex gap-3">
                <button onClick={() => { setSingleDelete(null); setSingleConfirmText(''); }} disabled={isDeletingOne} className="flex-1 py-3 bg-gray-100 text-gray-800 font-bold rounded-xl disabled:opacity-50">إلغاء</button>
                <button
                  onClick={handleDeleteOne}
                  disabled={isDeletingOne || !confirmMatchesIdentifier(singleConfirmText, singleDelete.identifier)}
                  className="flex-1 py-3 bg-red-500 text-white font-bold rounded-xl flex items-center justify-center gap-2 disabled:opacity-40"
                >
                  {isDeletingOne ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span> : 'نعم، احذف المستند'}
                </button>
              </div>
            </div>
          </div>
        )}

        {showOrphanModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm slide-down">
            <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl relative" role="dialog" aria-modal="true" aria-label="تأكيد حذف تسجيل الاشتراك">
              <button onClick={() => setShowOrphanModal(false)} disabled={isDeleting} className="absolute top-4 left-4 p-2 bg-gray-50 hover:bg-gray-100 rounded-full text-gray-500 disabled:opacity-50"><X size={16} /></button>
              <div className="w-14 h-14 bg-red-50 text-red-500 rounded-full flex items-center justify-center mb-5 mx-auto"><AlertTriangle size={28} /></div>
              <h3 className="text-xl font-bold text-center text-gray-900 mb-2">تأكيد الحذف النهائي</h3>
              <p className="text-sm text-gray-500 text-center mb-6">
                حذف نهائي لتسجيل اشتراك <span className="font-bold text-gray-800" dir="ltr">{orphanEmail}</span>؟
                هيقدر يسجل من جديد كعميل جديد ويرجع له البوب أب/اللعبة.
              </p>
              <div className="flex gap-3">
                <button onClick={() => setShowOrphanModal(false)} disabled={isDeleting} className="flex-1 py-3 bg-gray-100 text-gray-800 font-bold rounded-xl disabled:opacity-50">إلغاء</button>
                <button onClick={confirmPurgeOrphan} disabled={isDeleting} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-xl flex items-center justify-center gap-2 disabled:opacity-70">
                  {isDeleting ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span> : 'نعم، احذف نهائياً'}
                </button>
              </div>
            </div>
          </div>
        )}

        {backfill.stage !== 'idle' && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl p-6 max-w-2xl w-full shadow-2xl relative max-h-[85vh] overflow-y-auto" role="dialog" aria-modal="true" aria-label="تعبئة مستندات العملاء الناقصة">
              <button onClick={() => setBackfill({ stage: 'idle', plan: null, busy: false, result: null })} className="absolute top-4 left-4 p-2 bg-gray-50 hover:bg-gray-100 rounded-full text-gray-500" aria-label="إغلاق"><X size={16} /></button>
              <h3 className="text-xl font-bold mb-2">تعبئة مستندات العملاء الناقصة</h3>

              {backfill.stage === 'loading' && (
                <p className="text-sm text-gray-500 py-6 text-center">جارٍ حساب عدد الحسابات التي لا مستند لها…</p>
              )}

              {backfill.stage === 'preview' && backfill.plan && (
                <>
                  <p className="text-sm text-gray-600 leading-7">
                    عدد الحسابات التي لا مستند عميل لها: <b className="text-[#202223]">{backfill.plan.missingCount}</b>.
                    {" "}حسابات لها مستند وينقصها حقول فاضية: <b className="text-[#202223]">{backfill.plan.fillCount}</b> (لن تُلمس).
                  </p>
                  <p className="mt-1 text-[12px] text-gray-500">
                    المعاينة لا تكتب شيئًا. لن يُنشأ أي مستند قبل ضغط «تأكيد التعبئة».
                  </p>
                  {backfill.plan.willCreate?.length > 0 && (
                    <ul className="mt-4 divide-y divide-gray-100 border border-gray-100 rounded-xl max-h-72 overflow-y-auto text-[13px]">
                      {backfill.plan.willCreate.map((item) => (
                        <li key={item.key} className="p-3">
                          <div className="font-bold text-[#202223]" dir="ltr">{item.key}</div>
                          {item.phone ? <div className="text-gray-500" dir="ltr">{item.phone}</div> : null}
                          <div className="mt-1 text-[11px] text-gray-400">{Object.keys(item.fields || {}).join(" · ")}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-5 flex gap-3">
                    <button onClick={() => setBackfill({ stage: 'idle', plan: null, busy: false, result: null })} className="flex-1 py-3 bg-gray-100 text-gray-800 font-bold rounded-xl">إلغاء</button>
                    <button
                      onClick={confirmBackfill}
                      disabled={backfill.busy || !(backfill.plan.missingCount > 0)}
                      className="flex-1 py-3 bg-[#008060] text-white font-bold rounded-xl disabled:opacity-50"
                    >
                      {backfill.busy ? 'جارٍ الإنشاء…' : `تأكيد التعبئة (${backfill.plan.missingCount})`}
                    </button>
                  </div>
                </>
              )}

              {backfill.stage === 'done' && backfill.result && (
                <>
                  <p className="text-sm text-gray-600 leading-7">
                    تم إنشاء <b>{backfill.result.created}</b> مستند عميل.
                    {backfill.result.failed?.length ? ` وتعذّر ${backfill.result.failed.length}.` : ""}
                  </p>
                  <button onClick={() => setBackfill({ stage: 'idle', plan: null, busy: false, result: null })} className="mt-5 w-full py-3 bg-gray-100 text-gray-800 font-bold rounded-xl">إغلاق</button>
                </>
              )}
            </div>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw] px-5 py-3.5 rounded-2xl shadow-2xl text-sm font-bold text-white flex items-center gap-3 ${toast.type === 'error' ? 'bg-red-600' : 'bg-[#008060]'}`}
          >
            <span>{toast.message}</span>
            <button onClick={() => setToast(null)} aria-label="إغلاق التنبيه" className="shrink-0 p-1 rounded-full hover:bg-white/20"><X size={14} /></button>
          </div>
        )}

      </div>
    </div>
  );
}