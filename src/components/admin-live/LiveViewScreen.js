"use client";

import React, { useMemo, useState } from "react";
import "./liveView.css";
import LiveGlobe from "./LiveGlobe";
import {
  funnelCounts,
  funnelHeights,
  groupByLocation,
  visitorDots,
  newVsReturning,
  orderDots,
  locationLabel,
  ageLabel,
} from "@/lib/liveStats";

const MAX_SESSIONS = 50;
const fmt = n => Number(n || 0).toLocaleString("en-US");

const STATUS_LABEL = {
  browsing: "تصفّح",
  active_cart: "سلة",
  checkout: "تشيك أوت",
  purchased: "اشترى",
};

const MobileIcon = () => (
  <svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.4h2" /></svg>
);
const DesktopIcon = () => (
  <svg viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="12.5" rx="2" /><path d="M8.5 20h7M12 16.5V20" /></svg>
);
const PinIcon = () => (
  <svg viewBox="0 0 24 24"><path d="M12 21s7-5.2 7-11a7 7 0 1 0-14 0c0 5.8 7 11 7 11z" /><circle cx="12" cy="10" r="2.4" /></svg>
);

function Kpi({ label, value, unit, sub }) {
  return (
    <div className="lv-kpi">
      <div className="lbl">{label}</div>
      <div className="val">
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

function FunnelCol({ name, value, ratio, face }) {
  const h = `${Math.max(ratio * 100, value > 0 ? 4 : 0)}%`;
  return (
    <div className="lv-bcol">
      <div className="lv-bhead">
        <span className="lv-bn">{name}</span>
        <b className="lv-bv">{fmt(value)}</b>
      </div>
      <div className="lv-bplot">
        <span className="lv-bbar" style={{ height: value > 0 ? h : "2px" }} />
        {face ? <span className="lv-bface" style={{ height: value > 0 ? h : "2px" }} /> : null}
      </div>
    </div>
  );
}

/**
 * Presentational Live View. All numbers arrive as props; nothing here invents
 * data. `visitors` is the output of activeVisitors(); `stats` is the response of
 * /api/admin/live-stats (or null while loading / on failure).
 */
export default function LiveViewScreen({ visitors, stats, statsError = false, liveError = false, loading = false }) {
  const [showAll, setShowAll] = useState(false);

  const funnel = useMemo(() => funnelCounts(visitors), [visitors]);
  const heights = funnelHeights(funnel);
  const loc = useMemo(() => groupByLocation(visitors), [visitors]);
  const vDots = useMemo(() => visitorDots(visitors), [visitors]);
  const nvr = newVsReturning(stats?.today);
  const oDots = useMemo(() => orderDots(stats?.today?.provinces), [stats]);
  const shown = showAll ? visitors : visitors.slice(0, MAX_SESSIONS);
  const total = visitors.length;
  const cartValue = visitors.reduce((a, v) => a + (v.cartValue || 0), 0);

  const todayOrders = stats?.today?.orders;
  const showStats = stats && !statsError;

  return (
    <div className="lv">
      <div className="lv-app">
        <main className="lv-main">
          <div className="lv-head">
            <div>
              <h1 style={{ display: "inline" }}>الزيارات المباشرة</h1>
              <span className={`lv-now ${liveError ? "off" : ""}`}>
                <i /> {liveError ? "الاتصال متوقف" : loading ? "جاري التحميل" : "الآن"}
              </span>
            </div>
          </div>

          {liveError ? (
            <div className="lv-warn">تعذر الاتصال بالبيانات المباشرة. الأرقام اللحظية غير متاحة حاليًا.</div>
          ) : null}

          <div className="lv-kpis">
            <Kpi label="زوار الآن" value={fmt(total)} sub={cartValue > 0 ? `قيمة السلات ${fmt(cartValue)} ج.م` : "آخر 90 ثانية"} />
            <Kpi
              label="إجمالي المبيعات اليوم"
              value={showStats ? fmt(stats.today.sales) : "—"}
              unit={showStats ? "ج.م" : ""}
              sub={showStats ? `أمس: ${fmt(stats.yesterday.sales)} ج.م` : statsError ? "تعذر التحميل" : ""}
            />
            <Kpi
              label="الجلسات اليوم"
              value={showStats ? fmt(stats.today.sessions) : "—"}
              sub={showStats ? `أمس: ${fmt(stats.yesterday.sessions)} · زائر واحد = جلسة في اليوم` : statsError ? "تعذر التحميل" : ""}
            />
            <Kpi
              label="الطلبات اليوم"
              value={showStats ? fmt(todayOrders) : "—"}
              sub={showStats ? `أمس: ${fmt(stats.yesterday.orders)}` : statsError ? "تعذر التحميل" : ""}
            />
          </div>

          <section className="lv-card">
            <h2>
              سلوك العملاء <span className="cap">الآن · تراكمي</span>
            </h2>
            <div className="lv-behchart">
              <FunnelCol name="سلات نشطة" value={funnel.carts} ratio={heights.carts} face />
              <FunnelCol name="في التشيك أوت" value={funnel.checkout} ratio={heights.checkout} face />
              <FunnelCol name="اشتروا" value={funnel.purchased} ratio={heights.purchased} />
            </div>
            {funnel.carts === 0 ? (
              <p className="lv-empty">لا توجد سلات نشطة الآن. الأعمدة تظهر عندما يضيف زائر منتجًا للسلة.</p>
            ) : null}
          </section>

          <section className="lv-card">
            <h2>الجلسات حسب الموقع</h2>
            {loc.rows.length === 0 ? (
              <p className="lv-empty">
                {total === 0
                  ? "لا توجد جلسات نشطة الآن."
                  : "الموقع غير متاح بعد لهذه الجلسات. يظهر للزوار الذين يفتحون صفحة بعد هذا التحديث."}
              </p>
            ) : (
              loc.rows.map(r => (
                <div className="lv-locrow" key={r.label}>
                  <span className="name">{r.label}</span>
                  <div className="lv-locbar">
                    <div className="lv-track"><i style={{ width: `${Math.max(r.ratio * 100, 4)}%` }} /></div>
                    <span className="n">{fmt(r.count)}</span>
                  </div>
                </div>
              ))
            )}
            {loc.rows.length > 0 && loc.unknown > 0 ? (
              <p className="lv-locnote">{fmt(loc.unknown)} جلسة بدون موقع (لم تُحدّث الصفحة بعد).</p>
            ) : null}
            <p className="lv-locnote">الموقع تقريبي على مستوى المدينة، من Cloudflare.</p>
          </section>

          <section className="lv-card">
            <h2>
              عملاء جدد مقابل عائدين <span className="cap">اليوم</span>
            </h2>
            {nvr.known === 0 ? (
              <p className="lv-empty">
                لا توجد بيانات بعد. العدّ بدأ مع آخر تحديث للموقع: الزائر عائد لو زار في يوم سابق بنفس المتصفح،
                فالأرقام تبدأ جديدة بالكامل وتتراكم مع الأيام.
              </p>
            ) : (
              <>
                <div className="lv-nvr-legend">
                  <span><i style={{ background: "#2f6fed" }} /> جديد <b>{fmt(nvr.newCount)}</b></span>
                  <span><i style={{ background: "#7c3aed" }} /> عائد <b>{fmt(nvr.returningCount)}</b></span>
                </div>
                <div className="lv-nvr-bar">
                  <i style={{ width: `${nvr.newRatio * 100}%`, background: "#2f6fed" }} />
                  <i style={{ width: `${nvr.returningRatio * 100}%`, background: "#7c3aed" }} />
                </div>
                {stats?.today && nvr.known < stats.today.sessions ? (
                  <p className="lv-locnote">
                    {fmt(stats.today.sessions - nvr.known)} زيارة اليوم من قبل بدء هذا التصنيف غير محسوبة هنا.
                  </p>
                ) : null}
              </>
            )}
          </section>
        </main>

        <section className="lv-map">
          <div className="lv-map-title">
            الخريطة <span className="cap">اسحب للتدوير</span>
          </div>
          <LiveGlobe visitorDots={vDots} orderDots={oDots.dots} />
          <div className="lv-map-legend">
            <span><i style={{ background: "#7c3aed" }} /> طلبات اليوم{oDots.unplaced ? ` (${fmt(oDots.unplaced)} بدون محافظة)` : ""}</span>
            <span><i style={{ background: "#2563eb" }} /> الزوار الآن</span>
          </div>
        </section>

        <section className="lv-sessions-wrap">
          <div className="lv-card">
            <h2>
              الجلسات النشطة <span className="cap">آخر 90 ثانية · {fmt(total)} جلسة</span>
            </h2>
            {total === 0 ? (
              <p className="lv-empty">لا يوجد زوار نشطون في هذه اللحظة. الصفحة تتحدّث تلقائيًا.</p>
            ) : (
              <div className="lv-sessions">
                {shown.map(v => (
                  <div className="lv-sess" key={v.id}>
                    <span className="lv-dev">{v.device === "Mobile" ? <MobileIcon /> : <DesktopIcon />}</span>
                    <span className={`lv-chip lv-c-${v.status}`}>{STATUS_LABEL[v.status]}</span>
                    <span className="lv-path">{v.path}</span>
                    <span className="lv-val">{v.cartValue > 0 ? `${fmt(v.cartValue)} ج.م` : "—"}</span>
                    <span className="lv-loc">
                      <PinIcon /> {locationLabel(v) ? `≈ ${locationLabel(v)}` : "غير محدد"}
                    </span>
                    <span className="lv-age">{ageLabel(v.ageSec)}</span>
                  </div>
                ))}
              </div>
            )}
            {total > MAX_SESSIONS ? (
              <button type="button" className="lv-more" onClick={() => setShowAll(s => !s)}>
                {showAll ? "إظهار أقل" : `إظهار الكل (${fmt(total)})`}
              </button>
            ) : null}
          </div>
        </section>
      </div>
      <p className="lv-note" style={{ maxWidth: 1500, margin: "10px auto 0" }}>
        الأرقام اللحظية من اتصال الزوار المباشر. المبيعات والطلبات من قاعدة الطلبات بتوقيت القاهرة، وتتحدّث كل دقيقة.
      </p>
    </div>
  );
}
