"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, X } from "@/components/icons-extra";
import NotificationItem from "@/components/notifications/NotificationItem";
import IconHalo from "@/components/notifications/IconHalo";
import { readCustomerIdentity } from "@/lib/customerIdentity";
import {
  addReadId,
  badgeText,
  hideCleared,
  isLive,
  pruneReadIds,
  unreadCount,
} from "@/lib/notifications";

// مفاتيح التخزين المحلي: مفيش حسابات عملاء، فحالة القراءة على الجهاز نفسه.
const READ_KEY = "wind_notif_read_v1";
const CLEARED_KEY = "wind_notif_cleared_v1";
const CACHE_KEY = "wind_notif_cache_v1";
const CACHE_TTL_MS = 120000;

function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // التخزين ممتلئ أو ممنوع: الشارة تشتغل في الجلسة الحالية بس
  }
}

export default function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [readIds, setReadIds] = useState([]);
  const [clearedIds, setClearedIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const panelRef = useRef(null);
  const buttonRef = useRef(null);
  const lastFetchRef = useRef(0);
  const inFlightRef = useRef(false);

  // مفيش رجوع للكاش هنا: الكاش بيترسم فورًا عند التحميل في الـeffect تحت،
  // والعدد بيتحسب دايمًا من رد الشبكة عشان إشعار جديد يبان من غير ما
  // المستخدم يفتح البانل.
  const loadNotifications = useCallback(async () => {
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    try {
      const identity = readCustomerIdentity();
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: typeof identity.phone === "string" ? identity.phone : "",
          email: typeof identity.email === "string" ? identity.email : "",
        }),
      });
      const result = await response.json();
      if (!response.ok || !result?.success) throw new Error("failed");
      const list = Array.isArray(result.notifications) ? result.notifications : [];
      setItems(list);
      setFailed(false);
      writeJSON(CACHE_KEY, { at: Date.now(), items: list });
      lastFetchRef.current = Date.now();
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    // رسم فوري من آخر كاش (لو موجود) عشان الشارة تظهر بسرعة، وبعدها
    // طلب شبكة دايمًا عند تحميل الصفحة: عدد غير المقروء لازم يتحسب من
    // رد الـAPI نفسه، مش من كاش ممكن يكون فاضي أو قديم قبل نشر إشعار.
    const cached = readJSON(CACHE_KEY, null);
    if (cached && Array.isArray(cached.items)) setItems(cached.items);
    setReadIds(readJSON(READ_KEY, []));
    setClearedIds(readJSON(CLEARED_KEY, []));
    loadNotifications();
  }, [loadNotifications]);

  // إشعار انتهى أو اتوقف وهو مفتوح: يختفي من غير ما نعيد أي طلب.
  const liveItems = useMemo(
    () => hideCleared(items.filter((item) => isLive(item, Date.now())), clearedIds),
    [items, clearedIds],
  );

  const unread = useMemo(() => unreadCount(liveItems, readIds), [liveItems, readIds]);

  const markRead = useCallback((id) => {
    setReadIds((current) => {
      const next = addReadId(current, id);
      if (next !== current) writeJSON(READ_KEY, next);
      return next;
    });
  }, []);

  const markAllRead = useCallback(() => {
    const next = liveItems.map((item) => item.id);
    setReadIds(next);
    writeJSON(READ_KEY, next);
  }, [liveItems]);

  const clearAll = useCallback(() => {
    const next = Array.from(new Set([...clearedIds, ...liveItems.map((item) => item.id)]));
    setClearedIds(next);
    writeJSON(CLEARED_KEY, next);
    markAllRead();
  }, [clearedIds, liveItems, markAllRead]);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus?.();
  }, []);

  const openPanel = useCallback(() => {
    setOpen(true);
    if (Date.now() - lastFetchRef.current > CACHE_TTL_MS) loadNotifications();
  }, [loadNotifications]);

  // تنظيف قوائم التخزين من إشعارات لم تبقَ موجودة
  useEffect(() => {
    if (!items.length) return;
    setReadIds((current) => {
      const next = pruneReadIds(current, items);
      if (next.length !== current.length) writeJSON(READ_KEY, next);
      return next.length !== current.length ? next : current;
    });
  }, [items]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    // التركيز على البانل نفسه (مش على زرار الإغلاق) عشان مساحة الكيبورد
    // تشتغل من غير ما يظهر إطار تركيز على زرار مش مقصود.
    const focusTimer = setTimeout(() => {
      panelRef.current?.focus?.();
    }, 0);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      clearTimeout(focusTimer);
    };
  }, [open, close]);

  const handleOpenNotification = useCallback((notification) => {
    markRead(notification.id);
    const url = notification.ctaUrl || "";
    if (!url) return;
    close();
    if (url.startsWith("/")) {
      router.push(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, [close, markRead, router]);

  const badge = badgeText(unread);

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? close() : openPanel())}
        aria-label="الإشعارات"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative group p-2 text-black/70 hover:text-[#1A1A1A] transition-all"
      >
        <IconHalo icon={Bell} className="translate-y-[3px]" />
        {unread > 0 && (
          <span
            data-notif-badge
            className="absolute left-[20px] top-0 z-0 bg-[#E11D2E] text-white text-[9px] font-black min-w-5 h-5 px-1 tabular-nums flex items-center justify-center rounded-full border-2 border-white"
          >
            {badge}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-[998] bg-black/10 md:bg-transparent"
            onClick={close}
            aria-hidden="true"
          />
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="false"
            aria-label="الإشعارات"
            tabIndex={-1}
            dir="rtl"
            className="fixed left-3 right-3 top-[104px] z-[999] flex max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-[#EAEAEA] bg-white shadow-2xl outline-none md:top-[76px] md:right-auto md:left-3 md:w-[390px]"
          >
            <div className="flex items-center justify-between border-b border-[#EFEFEF] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell size={16} strokeWidth={1.8} />
                <h3 className="text-[13px] font-black text-[#111]">الإشعارات</h3>
                {unread > 0 && (
                  <span className="rounded-full bg-[#E11D2E] px-2 py-0.5 text-[9px] font-black text-white">
                    {badge}
                  </span>
                )}
              </div>
              <button
                type="button"
                data-notif-close
                onClick={close}
                aria-label="إغلاق الإشعارات"
                className="rounded-full p-1.5 text-[#777] hover:bg-[#F3F3F3] hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1A1A1A]/30"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-[#F2F2F2]">
              {loading && !liveItems.length ? (
                <div className="p-6 text-center text-[12px] font-semibold text-[#999]">جاري التحميل…</div>
              ) : liveItems.length ? (
                liveItems.map((notification) => (
                  <NotificationItem
                    key={notification.id}
                    notification={notification}
                    unread={!readIds.includes(notification.id)}
                    onOpen={handleOpenNotification}
                  />
                ))
              ) : (
                <div className="p-8 text-center">
                  <p className="text-[12.5px] font-bold text-[#777]">
                    {failed ? "مش قادرين نجيب الإشعارات دلوقتي. جرّب تاني بعد شوية." : "مفيش إشعارات جديدة."}
                  </p>
                </div>
              )}
            </div>

            {liveItems.length > 0 && (
              <div className="flex items-center justify-between gap-2 border-t border-[#EFEFEF] bg-[#FCFCFC] px-3 py-2">
                <button
                  type="button"
                  onClick={markAllRead}
                  disabled={unread === 0}
                  className="rounded-lg px-2.5 py-1.5 text-[11px] font-black text-[#1A1A1A] transition-colors hover:bg-[#F1F1F1] disabled:cursor-default disabled:text-[#B5B5B5]"
                >
                  تحديد الكل كمقروء
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  className="rounded-lg px-2.5 py-1.5 text-[11px] font-black text-[#B23B3B] transition-colors hover:bg-[#FBEDED]"
                >
                  مسح
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
