"use client";
import { collectionImageAlt } from "@/lib/imageAlt";
import { parseCollectionContent } from "@/lib/collectionContent";
import { COLLECTION_GUIDE_LINKS } from "@/lib/guidesLinks";
import { useState, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { getDb } from "../../../lib/firebase";
import { collection, query, where, getDocs, limit, orderBy, startAfter, doc, getDoc } from 'firebase/firestore/lite';
import { isProductHiddenFromListings } from '@/lib/inventoryHelpers';
import { isProductVisible } from '@/lib/variantOptions';
import { usePageReady, useGlobalLoader } from "../../../context/GlobalLoaderContext";
import ProductCard from "../../../components/products/ProductCard";
import { usePaginatedProducts } from "@/hooks/useFirestore";
import Link from "next/link";
import { ChevronDown, Layout } from '@/components/icons-extra';

const PAGE_SIZE = 12;

const SORT_OPTIONS = [
  { value: 'featured', label: 'المميز' },
  { value: 'newest', label: 'الأحدث' },
  { value: 'best-selling', label: 'الأكثر مبيعاً' },
  { value: 'price-asc', label: 'السعر: من الأقل إلى الأعلى' },
  { value: 'price-desc', label: 'السعر: من الأعلى إلى الأقل' },
];

export default function CategoryView({ initialSlug, initialCategoryData, initialProducts, initialLastDocId, initialHasMore }) {
  const seeded = Array.isArray(initialProducts) && initialProducts.length > 0;
  const seededIds = useRef(new Set(seeded ? initialProducts.map((product) => product.id) : []));
  const seededStatsRequest = useRef(null);
  const pathname = usePathname();
  const currentSlug = initialSlug;
  const { signalPageReady } = usePageReady();
  const { isVisible: loaderActive } = useGlobalLoader();

  const [seededStatsFailed, setSeededStatsFailed] = useState(false);
  const [products, setProducts] = useState(() => seeded ? initialProducts : []);
  const [categoryData, setCategoryData] = useState(initialCategoryData);
  const [loading, setLoading] = useState(!seeded);
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastDoc, setLastDoc] = useState(() => seeded && initialLastDocId ? { id: initialLastDocId } : null);
  const [hasMore, setHasMore] = useState(seeded && Boolean(initialHasMore));

  // Toolbar state
  const [sortBy, setSortBy] = useState('featured');
  const [showSortDropdown, setShowSortDropdown] = useState(false);
  const [gridColumns, setGridColumns] = useState(4); // 3 or 4 columns

  const { data: swrData } = usePaginatedProducts(currentSlug, PAGE_SIZE, null, { skipFirstFetch: seeded });

  useEffect(() => {
    if (swrData && !lastDoc) {
      setProducts(swrData.products);
      setLastDoc(swrData.lastDoc);
      setHasMore(Boolean(swrData.hasMore));
      setLoading(false);
    }
  }, [swrData]);

  useEffect(() => {
    if (!seeded) return;
    let active = true;
    if (!seededStatsRequest.current) {
      const handles = [...new Set(initialProducts.map((product) => product.handle || product.id).filter(Boolean))];
      if (!handles.length) return;
      seededStatsRequest.current = fetch(`/api/product-stats-batch?handles=${encodeURIComponent(handles.join(","))}`)
        .then((response) => response.ok ? response.json() : null)
        .catch(() => null);
    }
    seededStatsRequest.current.then((result) => {
      if (!active) return;
      if (!result?.stats) {
        // The settled batch stays in the ref. Restore the cards' normal lookup
        // for this visit without retrying the batch on later renders.
        setSeededStatsFailed(true);
        return;
      }
      setProducts((previous) => previous.map((product) => {
        if (!seededIds.current.has(product.id)) return product;
        const stat = result.stats[product.handle || product.id];
        return stat ? { ...product, reviewsCount: stat.count, rating: stat.rating } : product;
      }));
    });
    return () => { active = false; };
  }, [seeded, initialProducts]);

  // Close sort dropdown on outside click
  useEffect(() => {
    const handleClickOutside = () => setShowSortDropdown(false);
    if (showSortDropdown) {
      document.addEventListener('click', handleClickOutside);
      return () => document.removeEventListener('click', handleClickOutside);
    }
  }, [showSortDropdown]);

  const fetchMore = async () => {
    if (!lastDoc || loadingMore) return;

    setLoadingMore(true);

    try {
      const db = getDb();
      let baseQ;

      if (currentSlug === 'top-rated-all-time' || currentSlug === 'top-rated-weekly') {
        baseQ = query(collection(db, "products"), orderBy("rating", "desc"));
      } else if (currentSlug === 'most-liked-all-time') {
        baseQ = query(collection(db, "products"), orderBy("likesCount", "desc"));
      } else if (currentSlug === 'most-liked-weekly') {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));

        const weekStr = `${d.getUTCFullYear()}-W${Math.ceil((((d - new Date(Date.UTC(d.getUTCFullYear(), 0, 1))) / 86400000) + 1) / 7)}`;

        baseQ = query(
          collection(db, "products"),
          where("currentWeekId", "==", weekStr),
          orderBy("weeklyLikesCount", "desc")
        );
      } else {
        baseQ = query(
          collection(db, "products"),
          where("categories", "array-contains-any", [currentSlug, `/${currentSlug}`]),
          orderBy("createdAt", "desc")
        );
      }

      let cursor = lastDoc;
      // The cached first page carries only the cursor doc id: load that one document to continue
      // from exactly the same place as before (one read, only when "load more" is used).
      if (cursor && typeof cursor.data !== 'function') {
        cursor = await getDoc(doc(db, "products", cursor.id));
      }
      let newItems = [];
      let hasMoreAfterFetch = false;

      // جلب عدد كافٍ لإكمال 12 منتجًا ظاهرًا في الدفعة.
      while (newItems.length < PAGE_SIZE) {
        const remainingCount = PAGE_SIZE - newItems.length;

        const q = query(
          baseQ,
          startAfter(cursor),
          limit(remainingCount)
        );

        const snap = await getDocs(q);

        if (snap.empty) {
          hasMoreAfterFetch = false;
          break;
        }

        // تحريك المؤشر بعد آخر مستند، حتى المنتجات المخفية.
        cursor = snap.docs[snap.docs.length - 1];

        const visibleItems = snap.docs
          .map(doc => ({ id: doc.id, ...doc.data() }))
          .filter(p => isProductVisible(p) && !isProductHiddenFromListings(p.variants));

        newItems.push(...visibleItems);

        hasMoreAfterFetch = snap.docs.length === remainingCount;

        if (snap.docs.length < remainingCount) {
          hasMoreAfterFetch = false;
          break;
        }
      }

      // جلب إحصائيات المنتجات التي ستُعرض فقط.
      if (newItems.length > 0) {
        try {
          const handles = newItems
            .map(p => p.handle || p.id)
            .filter(Boolean);

          if (handles.length > 0) {
            const statsRes = await fetch(
              `/api/product-stats-batch?handles=${encodeURIComponent(handles.join(','))}`
            );

            if (statsRes.ok) {
              const { stats } = await statsRes.json();

              newItems = newItems.map(p => {
                const handle = p.handle || p.id;
                const stat = stats[handle];

                if (stat) {
                  return {
                    ...p,
                    reviewsCount: stat.count,
                    rating: stat.rating,
                  };
                }

                return p;
              });
            }
          }
        } catch (e) {
          console.error("WIND: Batch stats fetch failed for more products", e);
        }
      }

      setProducts(prev => [...prev, ...newItems]);
      setLastDoc(cursor);
      setHasMore(hasMoreAfterFetch);

    } catch (err) {
      console.error("Fetch More Error:", err);
    } finally {
      setLoadingMore(false);
    }
  };

  const ready = !loading && Boolean(products.length || categoryData.name);
  const lastReadyPath = useRef(null);
  useEffect(() => {
    if (ready && lastReadyPath.current !== pathname) {
      lastReadyPath.current = pathname;
      signalPageReady();
    }
  }, [ready, pathname, signalPageReady]);

  const hasBanner = categoryData.image || categoryData.bannerImage;
  const desktopGridCols = gridColumns === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3';
  const showToolbar = !loading && products.length > 0;

  return (
    <main className="min-h-screen bg-white pb-12" dir="rtl">

      <div className="max-w-[1440px] mx-auto">

        
{/* ── HERO BANNER ── */}
{hasBanner ? (
          <div className="relative w-full bg-[#FAF8F3] overflow-hidden px-4 md:px-8">
            <div className="relative w-full aspect-16-9 md:aspect-16-6 max-h-[400px]">

              <img
                src={categoryData.bannerImage || categoryData.image}
                alt={collectionImageAlt(categoryData.name)}
                fetchPriority="high"
                loading="eager"
                decoding="async"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/20 to-transparent" />
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
  <div className="flex items-center gap-2 text-white/65 text-[12px] font-store mb-4">
    <Link href="/" className="hover:text-white transition-colors">الرئيسية</Link>
    <span className="text-white/35">›</span>
    <span className="text-white/90">{categoryData.name}</span>
  </div>
  <h1 className="text-white text-xl md:text-3xl font-light tracking-wide leading-tight mb-4" style={{ fontFamily: "var(--font-store), system-ui, sans-serif" }}>
    {categoryData.name}
  </h1>
  {categoryData.description && (
    <p className="text-white/75 text-xs md:text-sm font-store leading-relaxed max-w-md">
      {categoryData.description}
    </p>
  )}
</div>
            </div>
          </div>
        ) : (
          /* Fallback: Text-only header when no banner image */
          <div className="px-4 md:px-8 pt-12 pb-8 text-center">
            <div className="flex items-center justify-center gap-3 mb-4">
              <span className="h-px w-8 bg-[#1A1A1A]/30" />
              <span className="text-[#888] text-[12px] font-bold tracking-[0.3em] uppercase font-store">
                {categoryData.subtitle || "WIND COLLECTION"}
              </span>
              <span className="h-px w-8 bg-[#1A1A1A]/30" />
            </div>
            <h1 className="text-3xl md:text-5xl font-bold text-[#1A1A1A] mb-4" style={{ fontFamily: "var(--font-store), system-ui, sans-serif" }}>
              {categoryData.name}
            </h1>
            {categoryData.description && (
              <p className="text-[#888] max-w-2xl mx-auto font-store text-sm md:text-base leading-relaxed">
                {categoryData.description}
              </p>
            )}
          </div>
        )}


        {/* ── TOOLBAR (Sort + Grid View + Count) ── */}
        {showToolbar && (
          <div className="px-4 md:px-8 my-4">
  <div className="flex items-center justify-between py-2">

              {/* Right side: Filter + Sort */}
              <div className="flex items-center gap-8">
                <button className="flex items-center gap-1.5 text-[#1A1A1A] text-[13px] font-store hover:text-[#888] transition-colors">
  <span>تصفية</span>
  <ChevronDown size={14} strokeWidth={2} />
</button>
                <div className="relative" onClick={(e) => e.stopPropagation()}>
                  <button
                    onClick={() => setShowSortDropdown(!showSortDropdown)}
                    className="flex items-center gap-2 text-[#1A1A1A] text-[13px] font-bold font-store hover:text-[#888] transition-colors"
                  >
                   
                    <span>{SORT_OPTIONS.find(o => o.value === sortBy)?.label || 'ترتيب'}</span>
                    <ChevronDown size={14} strokeWidth={2} className={`transition-transform duration-200 ${showSortDropdown ? 'rotate-180' : ''}`} />
                  </button>
                  {showSortDropdown && (
                    <div className="absolute top-full right-0 mt-1.5 bg-white border border-[#EAEAEA] rounded-xl shadow-lg z-30 min-w-[220px] overflow-hidden">
                      {SORT_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          onClick={() => { setSortBy(option.value); setShowSortDropdown(false); }}
                          className={`w-full text-right px-4 py-3 text-[13px] font-store transition-colors hover:bg-[#FAF8F3] ${
                            sortBy === option.value ? 'text-[#1A1A1A] font-bold bg-[#FAF8F3]' : 'text-[#666] font-medium'
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Left side: Product count + Grid view */}
              <div className="flex items-center gap-4">
                <span className="text-[#888] text-[12px] font-store">
                  {products.length} منتج
                </span>
               <div className="flex items-center gap-1.5">
  <button
    onClick={() => setGridColumns(4)}
    className={`w-8 h-8 flex items-center justify-center transition-colors ${gridColumns === 4 ? 'bg-[#1A1A1A]' : 'bg-[#E8E8E8]'}`}
    aria-label="عرض 4 أعمدة"
  >
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
  <rect x="3" y="2" width="1.5" height="10" fill={gridColumns === 4 ? '#fff' : '#666'} />
  <rect x="9" y="2" width="1.5" height="10" fill={gridColumns === 4 ? '#fff' : '#666'} />
</svg>
  </button>
  <button
    onClick={() => setGridColumns(3)}
    className={`w-8 h-8 flex items-center justify-center transition-colors ${gridColumns === 3 ? 'bg-[#1A1A1A]' : 'bg-[#D0D0D0]'}`}
    aria-label="عرض 3 أعمدة"
  >
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
  <rect x="1" y="2" width="1.5" height="10" fill={gridColumns === 3 ? '#fff' : '#666'} />
  <rect x="6" y="2" width="1.5" height="10" fill={gridColumns === 3 ? '#fff' : '#666'} />
  <rect x="11" y="2" width="1.5" height="10" fill={gridColumns === 3 ? '#fff' : '#666'} />
</svg>
  </button>
</div>
              </div>
            </div>
          </div>
        )}

        {/* ── PRODUCT GRID ── */}
        <div className="px-4 md:px-8">
          {!loading && products.length > 0 ? (
            <>
              <div className={`grid grid-cols-2 md:grid-cols-3 ${desktopGridCols} gap-4 md:gap-6 lg:gap-7`}>
                {products.map((product, productIndex) => (
                  <ProductCard key={product.id} {...product} priority={!hasBanner && productIndex === 0} sourceCategory={currentSlug} skipIndividualStats={!seededStatsFailed && seededIds.current.has(product.id)} />
                ))}
              </div>

              {hasMore && (
                <div className="mt-16 flex justify-center">
                  <button
                    onClick={fetchMore}
                    disabled={loadingMore}
                    className={`group flex flex-col items-center gap-3 transition-all duration-300 ${loadingMore ? 'opacity-50 cursor-wait' : 'hover:translate-y-1'}`}
                  >
                    <span className="text-[12px] md:text-[12px] font-bold text-[#1A1A1A] tracking-[0.4em] uppercase font-store">
                      {loadingMore ? 'جاري التحميل' : 'اكتشف المزيد'}
                    </span>
                    <div className="relative flex items-center justify-center w-12 h-12">
                      {loadingMore && (
                        <div className="absolute inset-0 border-2 border-[#1A1A1A]/10 border-t-[#1A1A1A] rounded-full animate-spin"></div>
                      )}
                      <ChevronDown
                        size={28}
                        strokeWidth={1.5}
                        className={`text-[#1A1A1A] transition-transform duration-500 ${loadingMore ? 'scale-75' : 'group-hover:translate-y-1'}`}
                      />
                    </div>
                  </button>
                </div>
              )}
            </>
          ) : !loading ? (
            <div className="text-center py-24 md:py-32 border border-[#EAEAEA] rounded-3xl bg-white shadow-sm max-w-3xl mx-auto">
              <p className="text-gray-500 mb-8 text-lg font-bold font-store">
                لا توجد قطع متوفرة في &ldquo;{categoryData.name}&rdquo; حالياً.
              </p>
              <Link
                href="/"
                className="bg-[#1A1A1A] text-white px-10 py-3.5 font-bold text-sm hover:bg-black transition-all duration-300 rounded-full shadow-md active:scale-95 inline-block font-store"
              >
                اكتشف باقي المجموعات
              </Link>
            </div>
          ) : null}
        </div>

        {/* ── COLLECTION CONTENT (admin bottomDescription, structured) ── */}
        {categoryData.bottomDescription && (
          <section className="mt-20 pt-10 border-t border-[#EAEAEA] max-w-4xl mx-auto px-4 md:px-8" aria-label={`عن ${categoryData.name}`}>
            <div className="text-[#555] text-sm md:text-base leading-loose font-store">
              {parseCollectionContent(categoryData.bottomDescription).map((block, index) => {
                const renderSegments = (segments) => segments.map((segment, i) =>
                  segment.type === "link" ? (
                    <Link key={i} href={segment.href} className="text-[#1A1A1A] font-bold underline underline-offset-4 decoration-[#1A1A1A]/30 hover:decoration-[#1A1A1A]">
                      {segment.text}
                    </Link>
                  ) : (
                    <span key={i}>{segment.text}</span>
                  )
                );
                if (block.type === "heading") {
                  return block.level === 2 ? (
                    <h2 key={index} className="text-[#1A1A1A] text-lg md:text-xl font-bold font-store mt-8 mb-3 first:mt-0">{renderSegments(block.segments)}</h2>
                  ) : (
                    <h3 key={index} className="text-[#1A1A1A] text-base md:text-lg font-bold font-store mt-6 mb-2">{renderSegments(block.segments)}</h3>
                  );
                }
                if (block.type === "list") {
                  return (
                    <ul key={index} className="list-disc pr-5 space-y-1.5 my-3">
                      {block.items.map((item, i) => <li key={i}>{renderSegments(item)}</li>)}
                    </ul>
                  );
                }
                return <p key={index} className="my-3">{renderSegments(block.segments)}</p>;
              })}
            </div>
          </section>
        )}

        {/* ── RELATED BUYING GUIDE (internal link) ── */}
        {COLLECTION_GUIDE_LINKS[currentSlug] && (
          <section className="mt-12 max-w-4xl mx-auto px-4 md:px-8" aria-label="دليل شراء مرتبط">
            <Link
              href={`/guides/${COLLECTION_GUIDE_LINKS[currentSlug].slug}`}
              className="block border border-[#EAEAEA] rounded-2xl p-6 hover:border-[#1A1A1A]/40 hover:shadow-md transition-all duration-300 bg-white text-center"
            >
              <span className="block text-[#1A1A1A] font-bold font-store text-lg">
                {COLLECTION_GUIDE_LINKS[currentSlug].label}
              </span>
              <span className="inline-block mt-2 text-sm font-bold text-[#1A1A1A] underline underline-offset-4 decoration-[#1A1A1A]/30">
                قراءة الدليل
              </span>
            </Link>
          </section>
        )}

      </div>
    </main>
  );
}