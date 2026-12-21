"use client";

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCart } from "@/context/CartContext"; 
import { useSettings } from "@/context/SettingsContext";
import { X, ShoppingBasket, ChevronLeft, ArrowRight, ChevronRight, Search, UserRound } from '@/components/icons-extra';
import HeaderSearch from '@/components/layout/HeaderSearch';
import AccountSheet from '@/components/layout/AccountSheet';
import NotificationBell from '@/components/notifications/NotificationBell';
import IconHalo from '@/components/notifications/IconHalo';
import IconBadge from '@/components/notifications/IconBadge';
import logo from '@/../public/logo.png';
import logoMark from '@/../public/logo-mark.png';


export default function Navbar() {
  const pathname = usePathname();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const { cartItems = [], offerBenefits, toggleCart } = useCart() || {};
  const autoGiftCount = (offerBenefits?.lines || []).reduce(
    (sum, line) => sum + line.discountedUnits.filter((unit) => unit.autoAdded === true).length,
    0
  );
  const cartDisplayCount = cartItems.length + autoGiftCount;
  
  const { settings: activeSettings } = useSettings();

  // شعار الموقع الأصلي بييجي بـ600×200 وحواليه هامش شفاف كبير (العلامة نفسها 136×92).
  // فبنستخدم نسخة مقصوصة على العلامة وبنحجمها بعرض العلامة الظاهرة، مش بعرض الصندوق.
  const configuredLogo = activeSettings?.logoUrl;
  const usesStockLogo = !configuredLogo || /\/logo\.png(\?.*)?$/.test(configuredLogo);
  const logoSrc = usesStockLogo ? logoMark.src : configuredLogo;

  // Smart sticky: hide on scroll down, show on scroll up
  const [prevScrollY, setPrevScrollY] = useState(0);
  const [navHidden, setNavHidden] = useState(false);
  const tickingRef = useRef(false);
  const HEADER_HEIGHT = 80; // announcement bar + nav bar
  const TOTAL_HIDE = 40; // announcement bar height
  const MIN_SCROLL = 80;

  useEffect(() => {
    const handleScroll = () => {
      if (tickingRef.current) return;
      window.requestAnimationFrame(() => {
        const currentY = window.scrollY;
        const delta = currentY - prevScrollY;
        if (currentY > MIN_SCROLL) {
          if (delta > 5 && currentY > TOTAL_HIDE) {
            setNavHidden(true);
          } else if (delta < -5) {
            setNavHidden(false);
          }
        } else {
          setNavHidden(false);
        }
        setPrevScrollY(currentY);
        tickingRef.current = false;
      });
      tickingRef.current = true;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [prevScrollY]);

  // دمج البيانات (الأولوية للبيانات الحية)
  const announcements = activeSettings?.announcements || ["WIND Shopping"];
  const liveMenuItems = activeSettings?.menuItems || [];

  // ⚡ 2. حالات المنيو والإعلانات
  const [categories, setCategories] = useState([]);
  const [activeLayer, setActiveLayer] = useState({ title: "الرئيسية", items: [] });
  const [history, setHistory] = useState([]);
  const [adIndex, setAdIndex] = useState(0);

  // --- شرط الإخفاء (الآدمن والـ Checkout) ---
  const shouldHideNavbar = pathname.startsWith('/admin') || pathname.startsWith('/checkout');

  // --- وظائف مساعدة ---
  const formatLink = (link) => {
    if (!link) return "/";
    if (link.startsWith('/') || link.startsWith('http')) return link;
    return `/collections/${link}`;
  };

  const sanitizeMenuItems = (items) => {
    if (!Array.isArray(items)) return [];
    return items.map(item => ({
      ...item,
      id: item.id || Math.random().toString(36).substr(2, 9),
      title: typeof item.title === 'string' ? item.title : "قسم",
      link: formatLink(item.link),
      children: sanitizeMenuItems(item.children || [])
    }));
  };

  // --- منطق تقليب الإعلانات ---
  const nextAd = () => {
    setAdIndex((prev) => (prev === announcements.length - 1 ? 0 : prev + 1));
  };
  const prevAd = () => {
    setAdIndex((prev) => (prev === 0 ? announcements.length - 1 : prev - 1));
  };

  // أوتوماتيك لتقليب الإعلانات
  useEffect(() => {
    if (announcements.length > 1) {
      const interval = setInterval(nextAd, 4000);
      return () => clearInterval(interval);
    }
  }, [announcements.length]);

  // تحديث المنيو عند وصول البيانات الحية
  useEffect(() => {
    if (liveMenuItems && liveMenuItems.length > 0) {
      const cleanData = sanitizeMenuItems(liveMenuItems);
      setCategories(cleanData);
      if (history.length === 0) {
        setActiveLayer({ title: activeSettings?.brandName || "WIND Catalogue", items: cleanData });
      }
    }
  }, [liveMenuItems, activeSettings?.brandName]);

  // --- محرك التنقل ---
  const openSubMenu = (item) => {
    setHistory([...history, activeLayer]);
    setActiveLayer({ title: item.title, items: item.children });
  };

  const goBack = () => {
    if (history.length === 0) return;
    const previousLayer = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setActiveLayer(previousLayer);
  };

  const closeMenu = () => {
    setIsMenuOpen(false);
    setTimeout(() => {
      setHistory([]);
      setActiveLayer({ title: activeSettings?.brandName || "WIND Catalogue", items: categories });
    }, 300);
  };

  // حماية الـ Build: لو في صفحة مستثناة لا ترسم شيئاً
  if (shouldHideNavbar) return null;

  return (
    <>
      <div className={`fixed top-0 left-0 right-0 z-[110] transition-all duration-500 ${navHidden ? '-translate-y-full' : 'translate-y-0'}`}>
        {/* 1. شريط الإعلانات العلوي */}
        <div className="bg-[#111] text-white h-9 flex items-center justify-center border-b border-[#222] px-4 transition-colors duration-700">
          <div className="flex items-center gap-4 md:gap-8 relative justify-center">
            <button onClick={prevAd} className="hover:scale-125 hover:text-white transition-all p-1 z-10">
              <ChevronLeft className="w-4 h-4 animate-arrow-slide-left cursor-pointer text-white/40" />
            </button>

            <div className="overflow-hidden relative h-6 flex justify-center items-center w-[250px] md:w-[350px]">
              {announcements.map((text, index) => (
                <span 
                  key={index}
                  className={`text-[10px] md:text-[11px] font-light tracking-[0.15em] absolute inset-0 flex items-center justify-center whitespace-nowrap font-tajawal
                  ${index === adIndex ? 'animate-slide-right-text' : 'opacity-0'}`}
                >
                  {text}
                </span>
              ))}
            </div>

            <button onClick={nextAd} className="hover:scale-125 hover:text-white transition-all p-1 z-10">
              <ChevronRight className="w-4 h-4 animate-arrow-slide-right cursor-pointer text-white/40" />
            </button>
          </div>
        </div>

        {/* 2. النافبار الأساسي */}
        <nav className="bg-white h-[56px] md:h-[64px] w-full">
        <div className="max-w-[1600px] mx-auto px-2 min-[360px]:px-3 md:px-6 h-full flex items-center justify-between gap-2">
          {/* مجموعة الأدوات: القائمة + الإشعارات + البحث — بعرض مساوي للمجموعة التانية عشان اللوجو يبقى في النص بالظبط */}
          <div className="flex flex-1 items-center gap-[10px]">
            <button onClick={() => setIsMenuOpen(true)} className="group flex h-[44px] items-center gap-3 text-black/70 hover:text-[#1A1A1A] transition-all">
              <span className="flex h-[24px] w-[24px] flex-col items-center justify-between py-[2px]">
                <span className="w-[20px] h-[1.5px] bg-current transition-all group-hover:w-[14px]"></span>
                <span className="w-[13px] h-[1.5px] bg-current transition-all group-hover:w-[20px]"></span>
                <span className="w-[20px] h-[1.5px] bg-current"></span>
              </span>
              <span className="hidden md:block text-[10px] font-black tracking-widest uppercase">Menu</span>
            </button>
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              aria-label="البحث في المنتجات"
              className="relative group flex h-[44px] w-[38px] items-center justify-center text-black/70 hover:text-[#1A1A1A] transition-all"
            >
              <IconHalo icon={Search} />
            </button>
            <NotificationBell />
          </div>

          <div className="shrink-0 flex justify-center">
            <Link href="/" className="block">
              <img 
                src={logoSrc} 
                alt={activeSettings?.brandName || "WIND Shopping"}
                className={usesStockLogo
                  ? "w-[36px] min-[360px]:w-[40px] md:w-[44px] h-auto object-contain translate-y-[10.3%] brightness-110 contrast-125 hover:scale-105 transition-transform duration-700"
                  : "h-10 md:h-14 w-auto max-w-[68px] min-[360px]:max-w-[88px] md:max-w-none object-contain brightness-110 contrast-125 hover:scale-105 transition-transform duration-700"}
              />
            </Link>
          </div>

          {/* مجموعة التسوق: الحساب + السلة (السلة بره زي ما هي) */}
          <div className="flex flex-1 items-center justify-end gap-[10px]">
            <button
              type="button"
              onClick={() => setIsAccountOpen(true)}
              aria-label="الحساب"
              className="relative group flex h-[44px] w-[38px] items-center justify-center text-black/70 hover:text-[#1A1A1A] transition-all"
            >
              <IconHalo icon={UserRound} />
            </button>
            <button onClick={toggleCart} className="relative group flex h-[44px] w-[38px] items-center justify-center text-black/70 hover:text-[#1A1A1A] transition-all">
              <IconHalo
                icon={ShoppingBasket}
                badge={cartDisplayCount > 0 ? <IconBadge count={cartDisplayCount} /> : null}
              />
            </button>
            {/* فراغ غير مرئي بعرض زر القائمة، في الطرف البرّاني، عشان مسافة اللوجو تبقى متساوية على الجناحين */}
            <span aria-hidden="true" className="invisible flex h-[44px] items-center gap-3">
              <span className="block h-[24px] w-[24px]"></span>
              <span className="hidden md:block text-[10px] font-black tracking-widest uppercase">Menu</span>
            </span>
          </div>
        </div>
        </nav>
      </div>

      <HeaderSearch open={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
      <AccountSheet open={isAccountOpen} onClose={() => setIsAccountOpen(false)} />

      {/* 3. المنيو الجانبي */}
      {isMenuOpen && (
        <div className="fixed inset-0 z-[1000] overflow-hidden" dir="rtl">
          <div className="absolute inset-0 bg-black/40 transition-opacity duration-300" onClick={closeMenu}></div>
          <div className="absolute top-0 right-0 w-full max-w-[85%] md:max-w-[400px] h-full bg-white border-l border-[#EBEBEB] shadow-xl flex flex-col animate-slide-in">
            <div className="px-6 border-b border-[#EBEBEB] bg-white flex justify-between items-center min-h-[72px]">
              {history.length > 0 ? (
                <button onClick={goBack} className="flex items-center gap-2 border border-[#E0E0E0] text-[#111] px-4 py-2 rounded-lg font-bold text-xs hover:bg-[#F5F5F5] transition-colors">
                  <ArrowRight size={14} strokeWidth={2.5} />
                  <span>رجوع</span>
                </button>
              ) : (
                <span className="text-[9px] font-black text-[#999] tracking-[0.4em] uppercase italic">WIND</span>
              )}
              <button onClick={closeMenu} className="text-[#999] hover:text-[#111] transition-colors p-2 border border-[#E8E8E8] rounded-full">
                <X size={18} />
              </button>
            </div>
            <div className="px-6 pt-5 pb-2">
              <h2 className="text-xl font-black text-[#111] animate-fade-in tracking-tight">{history.length === 0 ? "القائمة" : activeLayer.title}</h2>
              <div className="h-[1px] w-8 bg-[#111] mt-2 mb-1"></div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 pb-10 custom-scrollbar">
              <ul className="space-y-0">
                {activeLayer.items.map((item, i) => (
                  <li key={item.id || i} className="animate-fade-up" style={{ animationDelay: `${i * 0.03}s` }}>
                    {item.children?.length > 0 ? (
                      <button onClick={() => openSubMenu(item)} className="w-full flex items-center justify-between py-4 px-2 border-b border-[#F0F0F0] hover:bg-[#FAFAF8] group transition-all">
                        <span className="text-[15px] font-bold text-[#111] group-hover:text-[#333]">{item.title}</span>
                        <ChevronLeft size={16} className="text-[#bbb] group-hover:text-[#111] transition-colors" />
                      </button>
                    ) : (
                      <Link href={item.link} onClick={closeMenu} className="block py-4 px-2 border-b border-[#F0F0F0] text-[15px] font-semibold text-[#444] hover:text-[#111] transition-all">
                        {item.title}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div className="p-5 border-t border-[#EBEBEB] bg-white text-center">
              <p className="text-[8px] text-[#ccc] font-bold uppercase tracking-[0.5em]">WIND PREMIUM WEAR</p>
            </div>
          </div>
        </div>
      )}

      {/* الستايلات */}
      <style jsx global>{`
        @keyframes slide-right-text {
          0% { opacity: 0; transform: translateX(-30px); }
          15% { opacity: 1; transform: translateX(0); }
          85% { opacity: 1; transform: translateX(0); }
          100% { opacity: 0; transform: translateX(30px); }
        }
        .animate-slide-right-text { animation: slide-right-text 4s cubic-bezier(0.2, 0.8, 0.2, 1) infinite; }
        @keyframes arrow-slide-right { 0%, 100% { transform: translateX(-3px); opacity: 0.4; } 50% { transform: translateX(3px); opacity: 1; } }
        @keyframes arrow-slide-left { 0%, 100% { transform: translateX(3px); opacity: 0.4; } 50% { transform: translateX(-3px); opacity: 1; } }
        .animate-arrow-slide-right { animation: arrow-slide-right 2s ease-in-out infinite; }
        .animate-arrow-slide-left { animation: arrow-slide-left 2s ease-in-out infinite; }
        @keyframes slide-in { from { transform: translateX(100%); } to { transform: translateX(0); } }
        .animate-slide-in { animation: slide-in 0.3s cubic-bezier(0.2, 0.8, 0.2, 1); }
        @keyframes fade-up { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .animate-fade-up { animation: fade-up 0.2s ease-out forwards; opacity: 0; }
        @keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
        .animate-fade-in { animation: fade-in 0.3s ease-out; }
        .custom-scrollbar::-webkit-scrollbar { width: 2px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #ddd; border-radius: 10px; }
      `}</style>
    </>
  );
}