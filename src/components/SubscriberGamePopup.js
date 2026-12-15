"use client";

// نافذة لعبة الاشتراك: 3 تصويبات كرة سلة، والنتيجة تحدد نسبة الخصم من
// نظام خصم المشتركين الحالي (حتى عدم الإحراز له نسبة مخصصة من الأدمن).
// اللعب أولاً ثم الاشتراك بالإيميل ورقم الموبايل، فيصل العميل للنموذج
// وهو كسبان فعلاً، ويُطبَّق الخصم تلقائياً عند الدفع بنفس الإيميل.

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useSettings } from "@/context/SettingsContext";
import {
  GAME_ATTEMPTS,
  GAME_STORAGE_KEY,
  normalizeGameSettings,
  percentForScore,
  shouldShowGame,
} from "@/lib/subscriberGame";

const HOOP_CENTER = 50;
const HOOP_HALF_WIDTH = 11;

export default function SubscriberGamePopup() {
  const pathname = usePathname();
  const { settings } = useSettings();
  const game = normalizeGameSettings(settings?.promotions);

  const [visible, setVisible] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [score, setScore] = useState(0);
  const [marker, setMarker] = useState(0);
  const [shot, setShot] = useState(null); // "hit" | "miss" | null
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [subscribedElsewhere, setSubscribedElsewhere] = useState(false);
  const ownSubscribeRef = useRef(false);
  const rafRef = useRef(null);
  const dirRef = useRef(1);
  const markerRef = useRef(0);

  const persist = (patch) => {
    try {
      const prev = JSON.parse(localStorage.getItem(GAME_STORAGE_KEY) || "{}");
      localStorage.setItem(GAME_STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
    } catch {}
  };

  const finished = attempts >= GAME_ATTEMPTS;
  const percent = percentForScore(score, game);

  // الظهور: مرة واحدة بعد ثوانٍ، ولا يظهر في الأدمن أو عند الدفع،
  // ولا لمن اشترك، وبفترة تهدئة 14 يوماً بعد الإغلاق.
  // اشتراك من الفوتر (أو أي مكان آخر) يخفي النافذة ويضع علامة الاشتراك،
  // حتى لو حدث أثناء ثواني التأخير قبل الظهور.
  useEffect(() => {
    const onSubscribed = () => {
      if (ownSubscribeRef.current) return; // اشتراك اللعبة نفسه يعرض شاشة النجاح
      persist({ subscribed: true, subscribedAt: Date.now() });
      setSubscribedElsewhere(true);
      setVisible(false);
    };
    window.addEventListener("wind:subscribed", onSubscribed);
    return () => window.removeEventListener("wind:subscribed", onSubscribed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!game.enabled || subscribedElsewhere) return;
    if (pathname?.startsWith("/admin") || pathname?.startsWith("/checkout")) return;
    let state = null;
    try { state = JSON.parse(localStorage.getItem(GAME_STORAGE_KEY) || "null"); } catch {}
    if (!shouldShowGame(state)) return;
    const t = setTimeout(() => setVisible(true), 6000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.enabled, pathname, subscribedElsewhere]);

  // جلسة لعب من السيرفر قبل اللعب، يتحقق منها عند الاشتراك.
  useEffect(() => {
    if (!visible || sessionId) return;
    let cancelled = false;
    fetch("/api/subscriber-game/start", { method: "POST" })
      .then((r) => r.json())
      .then((b) => { if (!cancelled && b?.ok && b.sessionId) setSessionId(b.sessionId); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [visible, sessionId]);

  // مؤشر التصويب يتحرك يميناً ويساراً، والضغط في المنطقة الخضراء إصابة.
  useEffect(() => {
    if (!visible || finished || shot) return;
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(50, now - last);
      last = now;
      markerRef.current += dirRef.current * dt * 0.09;
      if (markerRef.current >= 100) { markerRef.current = 100; dirRef.current = -1; }
      if (markerRef.current <= 0) { markerRef.current = 0; dirRef.current = 1; }
      setMarker(markerRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [visible, finished, shot, attempts]);

  if (!visible) return null;

  const close = () => {
    if (!done) persist({ dismissedAt: Date.now() });
    setVisible(false);
  };

  const shoot = () => {
    if (shot || finished) return;
    const hit = Math.abs(markerRef.current - HOOP_CENTER) <= HOOP_HALF_WIDTH;
    setShot(hit ? "hit" : "miss");
    if (hit) setScore((s) => s + 1);
    setTimeout(() => {
      setAttempts((a) => a + 1);
      setShot(null);
    }, 900);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setSending(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "subscribe", source: "game", email, phone, gameScore: score, gameSessionId: sessionId, website: "" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) throw new Error(body.error || "تعذر الاشتراك الآن. حاول مرة أخرى.");
      persist({ subscribed: true, subscribedAt: Date.now() });
      ownSubscribeRef.current = true;
      window.dispatchEvent(new Event("wind:subscribed"));
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="sg-overlay" role="dialog" aria-modal="true" aria-label="لعبة خصم الاشتراك">
      <style jsx>{`
        .sg-overlay { position: fixed; inset: 0; z-index: 120; background: rgba(0,0,0,.55);
          display: flex; align-items: center; justify-content: center; padding: 16px; }
        .sg-card { background: #fff; color: #1A1A1A; width: 100%; max-width: 400px;
          padding: 28px 24px 24px; position: relative; text-align: center;
          font-family: 'Cairo', sans-serif; }
        .sg-close { position: absolute; top: 8px; inset-inline-end: 12px; background: none;
          border: 0; font-size: 22px; cursor: pointer; color: #666; line-height: 1; }
        .sg-title { font-size: 22px; font-weight: 800; margin: 0 0 6px; }
        .sg-sub { font-size: 14px; color: #555; margin: 0 0 18px; line-height: 1.8; }
        .sg-court { background: #1A1A1A; padding: 22px 16px 16px; margin-bottom: 16px; }
        .sg-hoop { font-size: 44px; line-height: 1; transition: transform .3s; }
        .sg-hoop.hit { transform: scale(1.25); }
        .sg-balls { font-size: 18px; letter-spacing: 6px; margin: 10px 0 14px; color: #fff; }
        .sg-bar { position: relative; height: 14px; background: #333; overflow: hidden; }
        .sg-zone { position: absolute; top: 0; bottom: 0; background: #2e7d32;
          left: ${HOOP_CENTER - HOOP_HALF_WIDTH}%; width: ${HOOP_HALF_WIDTH * 2}%; }
        .sg-marker { position: absolute; top: -2px; width: 4px; height: 18px; background: #fff; }
        .sg-btn { background: #1A1A1A; color: #fff; border: 0; width: 100%; padding: 13px;
          font-size: 16px; font-weight: 800; cursor: pointer; font-family: inherit; }
        .sg-btn:disabled { opacity: .55; cursor: default; }
        .sg-input { width: 100%; box-sizing: border-box; padding: 12px; margin-bottom: 10px;
          border: 1px solid #ccc; font-size: 15px; font-family: inherit; text-align: right; }
        .sg-error { color: #b3261e; font-size: 13px; margin: 0 0 10px; }
        .sg-win { font-size: 34px; font-weight: 900; margin: 4px 0; }
      `}</style>
      <div className="sg-card">
        <button className="sg-close" onClick={close} aria-label="إغلاق">×</button>
        {done ? (
          <>
            <p className="sg-title">تم الاشتراك بنجاح</p>
            <p className="sg-win">خصم {percent}%</p>
            <p className="sg-sub">سيُطبَّق الخصم تلقائياً عند الدفع عند استخدام نفس البريد الإلكتروني، دون الحاجة إلى إدخال أي كود.</p>
            <button className="sg-btn" onClick={close}>متابعة التسوق</button>
          </>
        ) : !finished ? (
          <>
            <p className="sg-title">صوّب واكسب خصمك</p>
            <p className="sg-sub">
              لديك {GAME_ATTEMPTS} محاولات، وخصم يصل إلى {game.basePercent}%.
              وحتى إن لم تُحرز أي سلة، ستحصل على خصم {game.missPercent}%.
            </p>
            <div className="sg-court">
              <div className={`sg-hoop ${shot === "hit" ? "hit" : ""}`}>🏀</div>
              <div className="sg-balls">
                {Array.from({ length: GAME_ATTEMPTS }, (_, i) => (i < score ? "●" : i < attempts ? "○" : "◐")).join("")}
              </div>
              <div className="sg-bar">
                <div className="sg-zone" />
                <div className="sg-marker" style={{ left: `calc(${marker}% - 2px)` }} />
              </div>
            </div>
            <button className="sg-btn" onClick={shoot} disabled={Boolean(shot)}>
              {shot === "hit" ? "أحرزت سلة" : shot === "miss" ? "لم تُحرز" : `تصويب (${attempts + 1} من ${GAME_ATTEMPTS})`}
            </button>
          </>
        ) : (
          <>
            <p className="sg-title">{score > 0 ? "أحسنت" : "حظ أوفر في المرة القادمة"}</p>
            <p className="sg-win">خصم {percent}%</p>
            <p className="sg-sub">اشترك بالبريد الإلكتروني ورقم الموبايل لتفعيل الخصم، وسيُطبَّق تلقائياً عند الدفع.</p>
            <form onSubmit={submit}>
              <input className="sg-input" type="email" required placeholder="البريد الإلكتروني"
                value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <input className="sg-input" type="tel" required placeholder="رقم الموبايل (11 رقماً)"
                value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" dir="ltr" />
              {error && <p className="sg-error">{error}</p>}
              <button className="sg-btn" type="submit" disabled={sending}>
                {sending ? "جارٍ الاشتراك" : `تفعيل خصم ${percent}%`}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
