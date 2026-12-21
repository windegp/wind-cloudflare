"use client";

// نافذة لعبة الاشتراك: 3 تصويبات كرة سلة بالتصميم المعتمد من إسلام،
// والنتيجة تحدد نسبة الخصم من نظام خصم المشتركين الحالي (حتى عدم
// الإحراز له نسبة مخصصة من الأدمن). اللعب أولاً ثم الاشتراك بالإيميل
// ورقم الموبايل، ويُطبَّق الخصم تلقائياً عند الدفع بنفس الإيميل.
// منطق السحب والإفلات والدقة مطابق للموك أب المعتمد حرفياً — لا يُغيَّر.

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useCart } from "@/context/CartContext";
import { useSettings } from "@/context/SettingsContext";
import { fbTrack } from "@/lib/fbTrack";
import { ttTrack } from "@/lib/ttTrack";
import {
  GAME_ATTEMPTS,
  GAME_SHOWN_VISIT_KEY,
  GAME_STORAGE_KEY,
  GAME_VIEWS_KEY,
  gameIntentReached,
  gameShowGate,
  markerKind,
  normalizeEgyptPhone,
  normalizeGameSettings,
  percentForScore,
  recordGameDismissal,
  recordGameImpression,
  shouldShowGame,
} from "@/lib/subscriberGame";
import { createShotRecorder } from "@/lib/subscriberGameShotSync";

const HOME = { x: 136, y: 330, r: 18 };
const HOOP = { x: 136, y: 118, r: 46 };
// كل الأرقام الظاهرة في النافذة عربية (١٥٪، ٥٪، المحاولة ١ من ٣).
// فحص بقاء الاشتراك مرة واحدة لكل تحميل صفحة (لا sessionStorage:
// جلسة متصفح طويلة كانت تمنع إعادة الفحص بعد حذف الأدمن للاشتراك،
// فلا ترجع النافذة أبداً في نفس الجلسة).
let statusCheckedFor = null;
const arNum = (n) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);

export default function SubscriberGamePopup() {
  const pathname = usePathname();
  const { settings } = useSettings();
  const { cartItems, cartItemsLoaded } = useCart();
  const game = normalizeGameSettings(settings?.promotions);

  const [visible, setVisible] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [score, setScore] = useState(0);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [revealScore, setRevealScore] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [subscribedElsewhere, setSubscribedElsewhere] = useState(false);
  const [reminder, setReminder] = useState(false);
  const [counter, setCounter] = useState(0);
  const [celebration, setCelebration] = useState(false);
  const ownSubscribeRef = useRef(false);
  const canvasRef = useRef(null);
  const stateRef = useRef(null);
  // جلسة اللعبة والتصويبات المسجلة على السيرفر: كل تصويبة تتبعت لحظة
  // إطلاقها، والنتيجة اللي تُحفظ للمشترك هي نتيجة السيرفر. shotSync هى
  // حالة التسجيل الظاهرة للعميل: idle / saving / failed.
  const sessionIdRef = useRef(null);
  const sessionPromiseRef = useRef(null);
  const [shotSync, setShotSync] = useState("idle");
  if (!stateRef.current) {
    stateRef.current = {
      ball: { ...HOME }, drag: null, flying: null, shots: 0, score: 0,
      msg: "", msgColor: "#c96a3b", netSway: 0, spin: 0,
      timers: [],
    };
  }

  const persist = (patch) => {
    try {
      const prev = JSON.parse(localStorage.getItem(GAME_STORAGE_KEY) || "{}");
      localStorage.setItem(GAME_STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
    } catch {}
    // علامة كوكي أيضاً: localStorage وحده يضيع في متصفحات التطبيقات
    // أو عند اختلاف النطاق، فتظهر اللعبة لمن سجل فعلاً.
    if (patch.subscribed) {
      try {
        // الكوكي يحمل البريد أيضاً: لو localStorage غير متاح لا تُعامل
        // العلامة كقديمة وتُمسح كل مرة فتعود النافذة بلا نهاية.
        const em = String(patch.subscribedEmail || "").toLowerCase().trim();
        if (em) {
          document.cookie = `${GAME_STORAGE_KEY}=subscribed:${encodeURIComponent(em)}; max-age=${365 * 24 * 60 * 60}; path=/; SameSite=Lax`;
        } else if (!hasSubscribedMarker()) {
          document.cookie = `${GAME_STORAGE_KEY}=subscribed; max-age=${365 * 24 * 60 * 60}; path=/; SameSite=Lax`;
        }
      } catch {}
    }
  };
  const cookieMarker = () => {
    try {
      const hit = document.cookie.split(";").map((c) => c.trim())
        .find((c) => c.startsWith(`${GAME_STORAGE_KEY}=subscribed`));
      if (!hit) return null;
      const value = hit.slice(GAME_STORAGE_KEY.length + 1);
      const email = value.startsWith("subscribed:")
        ? decodeURIComponent(value.slice("subscribed:".length)) : "";
      return { subscribed: true, subscribedEmail: email || undefined };
    } catch { return null; }
  };
  const hasSubscribedMarker = () => {
    try {
      if (JSON.parse(localStorage.getItem(GAME_STORAGE_KEY) || "null")?.subscribed) return true;
    } catch {}
    return Boolean(cookieMarker());
  };

  // ظهور وأقفال النافذة محفوظة للزائر: تعيش بعد الريلود، والظهور يزيد مرة
  // واحدة عند العرض الفعلي فلا يزيده الريلود، والقفل منفصل عنه في العدد.
  const viewsRef = useRef(null);
  const getViews = () => {
    if (!viewsRef.current) {
      try { viewsRef.current = JSON.parse(localStorage.getItem(GAME_VIEWS_KEY) || "null"); } catch {}
      if (!viewsRef.current) viewsRef.current = {};
    }
    return viewsRef.current;
  };
  const saveViews = (next) => {
    viewsRef.current = next;
    try { localStorage.setItem(GAME_VIEWS_KEY, JSON.stringify(next)); } catch {}
  };
  const shownThisVisit = () => {
    try { return sessionStorage.getItem(GAME_SHOWN_VISIT_KEY) === "1"; } catch { return false; }
  };
  const showGame = () => {
    saveViews(recordGameImpression(getViews(), Date.now()));
    try { sessionStorage.setItem(GAME_SHOWN_VISIT_KEY, "1"); } catch {}
    setVisible(true);
  };

  // إشارات النية تختار اللحظة، والضمانة أن النافذة تظهر فعلاً: نية الخروج
  // (ديسكتوب) تفتحها فوراً، أو عمق تمرير ٥٠٪ مع ٤٠ ثانية بقاء، وإلا أول
  // سكون بعد ٦٠ ثانية، وعند ٩٠ ثانية تظهر مهما كان — فمن لا يسكن ولا
  // يخرج بضغطة ما زال يراها.
  const armForIntent = () => {
    const startedAt = Date.now();
    let lastInteractionAt = Date.now();
    let exitIntent = false;
    let stopped = false;
    const mark = () => { lastInteractionAt = Date.now(); };
    const onOut = (e) => { if (!e.relatedTarget && e.clientY <= 0) exitIntent = true; };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((name) => window.addEventListener(name, mark, { passive: true, capture: true }));
    document.addEventListener("mouseout", onOut, { passive: true });
    const scrollPct = () => {
      const height = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
      if (height <= window.innerHeight) return 100;
      return ((window.scrollY + window.innerHeight) / height) * 100;
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(iv);
      events.forEach((name) => window.removeEventListener(name, mark, { capture: true }));
      document.removeEventListener("mouseout", onOut);
    };
    const iv = setInterval(() => {
      const now = Date.now();
      if (!gameIntentReached({
        exitIntent,
        scrollPct: scrollPct(),
        dwellMs: now - startedAt,
        quietMs: now - lastInteractionAt,
      })) return;
      stop();
      showGame();
    }, 1000);
    return stop;
  };

  const startWhenEligible = () => {
    const gate = gameShowGate({
      views: getViews(),
      now: Date.now(),
      subscribed: hasSubscribedMarker(),
      cartCount: cartItems.length,
      cartReady: cartItemsLoaded,
      shownThisVisit: shownThisVisit(),
    });
    // لازم ترجع undefined مش null: React بينادي أي قيمة غير undefined
    // كأنها دالة تنظيف، فـnull بيقتل الشجرة كلها عند أول cleanup
    // (react-dom commitHookEffectListUnmount).
    if (!gate.allowed) return undefined;
    return armForIntent();
  };

  const finished = attempts >= GAME_ATTEMPTS;
  const percent = percentForScore(revealScore ?? score, game);

  useEffect(() => {
    const onSubscribed = (event) => {
      if (ownSubscribeRef.current) return;
      persist({ subscribed: true, subscribedAt: Date.now(), subscribedEmail: String(event?.detail?.email || "").toLowerCase().trim() || undefined });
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
    if (hasSubscribedMarker()) {
      // لو حذف الأدمن الاشتراك نهائياً ترجع اللعبة: نتحقق من السيرفر
      // بالبريد المحفوظ في علامة الجهاز، ولو لم يعد موجوداً نمسح العلامة.
      let state = null;
      try { state = JSON.parse(localStorage.getItem(GAME_STORAGE_KEY) || "null"); } catch {}
      const marker = markerKind(state?.subscribed ? state : cookieMarker(), hasSubscribedMarker());
      const clearMarkerAndShow = () => {
        try { localStorage.removeItem(GAME_STORAGE_KEY); } catch {}
        try { document.cookie = `${GAME_STORAGE_KEY}=; max-age=0; path=/; SameSite=Lax`; } catch {}
        try { sessionStorage.removeItem(GAME_SHOWN_VISIT_KEY); } catch {}
        statusCheckedFor = null;
        setSubscribedElsewhere(false);
        return startWhenEligible();
      };
      if (marker.kind === "legacy") {
        // علامة قديمة بلا بريد: لا يمكن التحقق من حذفها، فتُمسح مرة
        // واحدة وتظهر النافذة. من اشتراكه قائم وإدخال نفس بريده يرجع
        // alreadyRegistered بنتيجته الأولى (لا خصم ثانٍ) وتُرقّى علامته.
        const stop = clearMarkerAndShow();
        return () => { if (stop) stop(); };
      }
      const markerEmail = marker.email;
      // فحص واحد لكل تحميل صفحة، لا مع كل تنقّل — وإعادة تحميل الصفحة
      // بعد حذف الأدمن تعيد الفحص فترجع النافذة.
      if (statusCheckedFor === markerEmail) return;
      let cancelled = false;
      let stopShowing = null;
      fetch("/api/subscriber-game/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: markerEmail }),
      })
        .then((r) => r.json())
        .then((b) => {
          if (!b?.ok) return; // failed check: allow retry on next navigation
          if (cancelled) return; // لا تُخزَّن نتيجة لم تُطبَّق
          statusCheckedFor = markerEmail;
          if (b.subscribed) return;
          stopShowing = clearMarkerAndShow();
        })
        .catch(() => {});
      return () => { cancelled = true; if (stopShowing) stopShowing(); };
    }
    let state = null;
    try { state = JSON.parse(localStorage.getItem(GAME_STORAGE_KEY) || "null"); } catch {}
    if (!shouldShowGame(state)) return;
    return startWhenEligible();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.enabled, pathname, subscribedElsewhere, cartItems.length, cartItemsLoaded]);

  // جلسة لعب من السيرفر قبل اللعب، يتحقق منها عند الاشتراك.
  useEffect(() => {
    if (!visible || sessionPromiseRef.current) return;
    sessionPromiseRef.current = fetch("/api/subscriber-game/start", { method: "POST" })
      .then((r) => r.json())
      .then((b) => (b?.ok && b.sessionId ? b.sessionId : null))
      .catch(() => null)
      .then((id) => {
        if (id) { sessionIdRef.current = id; setSessionId(id); }
        return id;
      });
  }, [visible]);

  // تسجيل التصويبة على السيرفر لحظة إطلاقها: السيرفر يعيد حساب المسار من
  // موضع الإطلاق ويحتفظ بالنتيجة، فلا يمكن إرسال نتيجة من غير لعب.
  // الطلبات متسلسلة حتى يصل ترتيب المحاولات صحيحاً.
  const postShot = async ({ index, x, y }) => {
    const send = async (attempt) => {
      const id = sessionIdRef.current || (await sessionPromiseRef.current);
      if (!id) return false;
      try {
        const res = await fetch("/api/subscriber-game/shot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: id, index, x, y }),
        });
        // 409 معناه إن السيرفر سجل التصويبة دي بالفعل (رد ضاع مثلاً).
        if (res.ok || res.status === 409) return true;
        if (res.status >= 500 && attempt < 1) return send(attempt + 1);
        return false;
      } catch {
        if (attempt < 1) return send(attempt + 1);
        return false;
      }
    };
    return send(0);
  };
  const shotRecorderRef = useRef(null);
  if (!shotRecorderRef.current) {
    shotRecorderRef.current = createShotRecorder(postShot, { onStateChange: setShotSync });
  }
  const recordShot = (x, y) => {
    shotRecorderRef.current.record(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
  };

  // عدّاد النسبة في شاشة التفعيل: من صفر حتى نسبة الخصم.
  useEffect(() => {
    if (!done) return;
    setCounter(0);
    let n = 0;
    const iv = setInterval(() => {
      n++;
      setCounter(Math.min(n, percent));
      if (n >= percent) clearInterval(iv);
    }, 60);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  // قصاصات الاحتفال تنزل بمجرد انتهاء اللعب وظهور شاشة البيانات،
  // لا بعد التسجيل، وبنفس كود قصاصات السلة حرفياً (84 قصاصة،
  // نزول 3.25 ثانية، وتختفي بعد 5.4 ثانية).
  useEffect(() => {
    if (!finished || score <= 0) return;
    setCelebration(true);
    const timer = window.setTimeout(() => setCelebration(false), 5400);
    return () => window.clearTimeout(timer);
  }, [finished, score]);

  // رسم اللعبة ومنطقها — مطابق للموك أب المعتمد.
  useEffect(() => {
    if (!visible || finished || done) return;
    const cv = canvasRef.current;
    if (!cv) return;
    const x = cv.getContext("2d");
    x.setTransform(3, 0, 0, 3, 0, 0); // رسم بدقة 3 أضعاف لحدة النصوص
    const s = stateRef.current;

    const launchVel = () => {
      const dx = s.ball.x - HOME.x, dy = HOME.y - s.ball.y;
      return { vx: dx * 0.055, vy: -(6 + dy * 0.075) };
    };
    const ballR = () => {
      const t = Math.max(0, Math.min(1, (HOME.y - s.ball.y) / (HOME.y - HOOP.y)));
      return HOME.r * (1 - 0.35 * t);
    };

    const drawHoop = () => {
      const sway = Math.sin(s.netSway) * 5 * Math.max(0, 1 - s.netSway / 18);
      x.fillStyle = "#fff"; x.shadowColor = "rgba(0,0,0,.10)"; x.shadowBlur = 16; x.shadowOffsetY = 5;
      x.beginPath(); x.roundRect(52, 14, 168, 104, 10); x.fill(); x.shadowBlur = 0; x.shadowOffsetY = 0;
      x.strokeStyle = "#9aa5b1"; x.lineWidth = 1.5;
      x.beginPath(); x.roundRect(52, 14, 168, 104, 10); x.stroke();
      x.fillStyle = "#111"; x.font = "700 12px Cairo, system-ui"; x.textAlign = "center";
      x.fillText("العب واكسب", 136, 40);
      x.strokeStyle = "#E86A33"; x.lineWidth = 2.4;
      x.beginPath(); x.roundRect(113, 58, 46, 42, 3); x.stroke();
      x.fillStyle = "#E86A33"; x.fillRect(128, 100, 16, 14);
      const top = HOOP.y, bot = HOOP.y + 64, topHalf = HOOP.r - 4, botHalf = 22, rows = 4, cols = 7;
      const pts = [];
      for (let rI = 0; rI <= rows; rI++) {
        const t = rI / rows, y = top + (bot - top) * t;
        const half = topHalf + (botHalf - topHalf) * Math.pow(t, 0.75);
        const row = [];
        for (let cI = 0; cI < cols; cI++) {
          const u = cI / (cols - 1);
          row.push({ x: HOOP.x - half + u * half * 2 + sway * t, y: y + Math.sin(u * Math.PI) * 3 * t });
        }
        pts.push(row);
      }
      x.strokeStyle = "#9aa5b1"; x.lineWidth = 1.3; x.lineCap = "round";
      for (let rI = 0; rI < rows; rI++) for (let cI = 0; cI < cols; cI++) {
        const a = pts[rI][cI];
        const b = pts[rI + 1][Math.min(cols - 1, cI + 1)];
        const c = pts[rI + 1][Math.max(0, cI - 1)];
        x.beginPath(); x.moveTo(a.x, a.y);
        x.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + 2, b.x, b.y); x.stroke();
        x.beginPath(); x.moveTo(a.x, a.y);
        x.quadraticCurveTo((a.x + c.x) / 2, (a.y + c.y) / 2 + 2, c.x, c.y); x.stroke();
      }
      pts[rows].forEach((p) => { x.beginPath(); x.moveTo(p.x, p.y); x.lineTo(p.x, p.y + 5); x.stroke(); });
      x.strokeStyle = "#E86A33"; x.lineWidth = 4;
      x.beginPath(); x.ellipse(HOOP.x, HOOP.y, HOOP.r, 11, 0, 0, 7); x.stroke();
      x.strokeStyle = "rgba(255,255,255,.35)"; x.lineWidth = 1.2;
      x.beginPath(); x.ellipse(HOOP.x, HOOP.y - 1.5, HOOP.r - 2, 9.5, 0, Math.PI * 1.05, Math.PI * 1.95); x.stroke();
    };

    const draw = () => {
      x.clearRect(0, 0, 272, 386);
      drawHoop();
      // ظل الكرة على الأرض يصغر كلما ارتفعت.
      const shT = Math.max(0, Math.min(1, (HOME.y - s.ball.y) / (HOME.y - HOOP.y)));
      x.fillStyle = `rgba(0,0,0,${0.14 - 0.09 * shT})`;
      x.beginPath(); x.ellipse(s.ball.x, 362, 20 - 9 * shT, 5 - 2 * shT, 0, 0, 7); x.fill();
      if (s.drag) {
        const v = launchVel();
        x.fillStyle = "#7c8694";
        let px = s.ball.x, py = s.ball.y, vx = v.vx, vy = v.vy, shown = 0;
        for (let i = 0; i < 90 && shown < 11; i++) {
          vy += 0.42;
          if (vy > 0 && py > HOOP.y - 44 && py < HOOP.y && Math.abs(px - HOOP.x) < 56)
            vx += (HOOP.x - px) * 0.02;
          px += vx; py += vy;
          if (i % 3 === 1 && py < s.ball.y - 8) { x.beginPath(); x.arc(px, py, 2.0, 0, 7); x.fill(); shown++; }
        }
      }
      const r = ballR();
      if (!s.flying) {
        x.strokeStyle = "#b9c1ca"; x.lineWidth = 1.3;
        x.beginPath(); x.arc(s.ball.x, s.ball.y - r * 0.55, r * 1.15, Math.PI * 0.95, Math.PI * 2.05); x.stroke();
      }
      const g = x.createRadialGradient(s.ball.x - r * 0.4, s.ball.y - r * 0.45, r * 0.15, s.ball.x, s.ball.y, r * 1.05);
      g.addColorStop(0, "#ffb26b"); g.addColorStop(0.55, "#ef8438"); g.addColorStop(1, "#c65a1e");
      x.beginPath(); x.arc(s.ball.x, s.ball.y, r, 0, 7); x.fillStyle = g; x.fill();
      x.save(); x.beginPath(); x.arc(s.ball.x, s.ball.y, r, 0, 7); x.clip();
      x.translate(s.ball.x, s.ball.y); x.rotate(s.spin);
      x.strokeStyle = "rgba(70,35,10,.8)"; x.lineWidth = 1.4;
      x.beginPath(); x.moveTo(-r, 0); x.lineTo(r, 0); x.stroke();
      x.beginPath(); x.moveTo(0, -r); x.lineTo(0, r); x.stroke();
      x.beginPath(); x.ellipse(-r * 0.95, 0, r * 0.55, r, 0, 0, 7); x.stroke();
      x.beginPath(); x.ellipse(r * 0.95, 0, r * 0.55, r, 0, 0, 7); x.stroke();
      x.restore();
      x.beginPath(); x.arc(s.ball.x, s.ball.y, r, 0, 7);
      x.strokeStyle = "rgba(70,35,10,.85)"; x.lineWidth = 1.2; x.stroke();
      if (s.msg) {
        // رسالة داخل الشاشة بنفس ستايل نسخة كلود: شريط أسود عند
        // الإحراز وشريط فاتح عند الإخفاق.
        const scored = s.msg.includes("سلة محرزة");
        x.save(); x.shadowColor = "rgba(0,0,0,.12)"; x.shadowBlur = 10; x.shadowOffsetY = 3;
        x.fillStyle = scored ? "#111" : "#ffffff";
        x.beginPath();
        if (x.roundRect) x.roundRect(56, 236, 160, 40, 999); else x.rect(56, 236, 160, 40);
        x.fill(); x.restore();
        if (!scored) { x.strokeStyle = "#e3ddd0"; x.lineWidth = 1; x.beginPath(); if (x.roundRect) x.roundRect(56, 236, 160, 40, 999); else x.rect(56, 236, 160, 40); x.stroke(); }
        x.font = "700 15px Cairo, system-ui"; x.textAlign = "center"; x.textBaseline = "middle";
        if (scored) {
          const label = "سلة محرزة ", chk = "✓", w = x.measureText(label + chk).width;
          x.textAlign = "left"; x.fillStyle = "#fff"; x.fillText(label, 136 - w / 2, 257);
          x.fillStyle = "#EF8438"; x.fillText(chk, 136 - w / 2 + x.measureText(label).width, 257);
        } else { x.fillStyle = "#111"; x.fillText(s.msg, 136, 257); }
        x.textBaseline = "alphabetic";
      }
    };
    s.draw = draw;

    // عند الإحراز كلمات فقط دون قصاصات: اهتزاز الشبكة وحده.
    const animateFx = () => {
      const iv = setInterval(() => {
        s.netSway += 0.7;
        draw();
        if (s.netSway > 20) clearInterval(iv);
      }, 16);
      s.timers.push(iv);
    };

    const pos = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * 272 / r.width, y: (e.clientY - r.top) * 386 / r.height };
    };
    const onDown = (e) => {
      if (s.flying || s.shots >= GAME_ATTEMPTS) return;
      const p = pos(e);
      if (Math.hypot(p.x - s.ball.x, p.y - s.ball.y) <= s.ball.r + 24) {
        s.drag = { dx: s.ball.x - p.x, dy: s.ball.y - p.y };
        cv.setPointerCapture(e.pointerId);
        cv.style.cursor = "grabbing";
        draw();
      }
    };
    const onMove = (e) => {
      if (!s.drag) return;
      const p = pos(e);
      s.ball.x = Math.max(24, Math.min(248, p.x + s.drag.dx));
      s.ball.y = Math.max(150, Math.min(376, p.y + s.drag.dy));
      draw();
    };
    const release = () => {
      if (!s.drag) return;
      s.drag = null;
      cv.style.cursor = "grab";
      const dy = HOME.y - s.ball.y;
      if (dy < 14) { s.ball = { ...HOME }; draw(); return; }
      const v = launchVel();
      // موضع الإطلاق يُسجَّل على السيرفر قبل ما الكرة تطير.
      const shotX = s.ball.x;
      const shotY = s.ball.y;
      s.flying = { vx: v.vx, vy: v.vy, counted: false, inNet: false };
      s.shots++; s.msg = ""; s.spin = 0;
      recordShot(shotX, shotY);
      const iv = setInterval(() => {
        // بعد الإحراز تنزل الكرة ببطء داخل الشبكة.
        if (s.flying.inNet) s.flying.vy = Math.min(s.flying.vy + 0.08, 1.6);
        else s.flying.vy += 0.42;
        s.spin += 0.2;
        const py = s.ball.y;
        // مساعدة لطيفة قرب الحلقة: تصويب قريب من السلة يُحتسب سلة.
        if (s.flying.vy > 0 && s.ball.y > HOOP.y - 44 && s.ball.y < HOOP.y &&
            Math.abs(s.ball.x - HOOP.x) < 56)
          s.flying.vx += (HOOP.x - s.ball.x) * 0.02;
        s.ball.x += s.flying.vx; s.ball.y += s.flying.vy;
        if (py < HOOP.y && s.ball.y >= HOOP.y && s.flying.vy > 0 &&
            Math.abs(s.ball.x - HOOP.x) < HOOP.r + 6 && !s.flying.counted) {
          s.msg = "سلة محرزة ✓";
          s.score++; s.flying.counted = true; s.flying.inNet = true; s.msgColor = "#2e9e5b"; s.netSway = 0;
          setScore(s.score);
          try { navigator.vibrate?.(40); } catch {}
          s.ball.x = HOOP.x; s.flying.vx *= 0.1; s.flying.vy = 1.2;
          animateFx();
        }
        if (s.flying.inNet && s.ball.y > HOOP.y + 70) s.flying.inNet = false;
        draw();
        if (s.ball.y > 424 || s.ball.x < -45 || s.ball.x > 317) {
          clearInterval(iv);
          if (!s.flying.counted) { s.msg = "لم تدخل هذه المرة"; s.msgColor = "#d33"; }
          s.flying = null;
          setScore(s.score);
          draw();
          if (s.shots < GAME_ATTEMPTS) {
            const t = setTimeout(() => {
              s.ball = { ...HOME }; s.msg = ""; s.spin = 0;
              setAttempts(s.shots);
              draw();
            }, 1100);
            s.timers.push(t);
          } else {
            const t = setTimeout(() => setAttempts(s.shots), 1100);
            s.timers.push(t);
          }
        }
      }, 16);
      s.timers.push(iv);
    };

    cv.addEventListener("pointerdown", onDown);
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerup", release);
    cv.addEventListener("pointercancel", release);
    draw();
    return () => {
      cv.removeEventListener("pointerdown", onDown);
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerup", release);
      cv.removeEventListener("pointercancel", release);
      s.timers.forEach((t) => { clearInterval(t); clearTimeout(t); });
      s.timers = [];
    };
  }, [visible, finished, done]);

  if (!visible) return null;

  const close = () => {
    // القفل من غير اشتراك يزيد عدده، وبعد ثالث قفل تختفي ٣٠ يوماً.
    if (!done) saveViews(recordGameDismissal(getViews(), Date.now()));
    setVisible(false);
  };
  // زر الإغلاق يعرض تذكيراً رسمياً يختلف حسب المرحلة، إلا بعد تفعيل
  // الخصم فيغلق مباشرة ويرجع العميل لنفس الصفحة.
  const requestClose = () => {
    // أول X يعرض التذكير، وX داخل التذكير يخرج فوراً مثل «لا، شكراً».
    if (done || reminder) { close(); return; }
    setReminder(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    // ممنوع نعرض خصم قبل ما كل التصويبات تتسجل على السيرفر: النسبة اللي
    // يشوفها العميل لازم تكون هي نفسها اللي اتحفظت له.
    const syncState = await shotRecorderRef.current.whenIdle();
    if (syncState === "failed") {
      setShotSync("failed");
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "subscribe", source: "game", email, phone: normalizeEgyptPhone(phone), gameScore: score, gameSessionId: sessionIdRef.current || sessionId, website: "" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) throw new Error(body.error || "تعذر الاشتراك الآن. حاول مرة أخرى.");
      if (body.alreadyRegistered) {
        // مسجل سابقاً بنفس الإيميل أو التليفون: لا خصم ثانٍ،
        // وتظهر نتيجته الأولى فقط، وتُحفظ علامة الجهاز فلا تظهر اللعبة مجدداً.
        if (body.gameScore !== null && body.gameScore !== undefined && Number.isFinite(Number(body.gameScore))) setRevealScore(Number(body.gameScore));
        persist({ subscribed: true, subscribedAt: Date.now(), subscribedEmail: email.toLowerCase().trim() });
        ownSubscribeRef.current = true;
        setDone(true);
        return;
      }
      // نفس تتبّع ليدز الاشتراك الحالي (Meta Lead + TikTok SubmitForm)،
      // مع رقم الموبايل إضافة إلى البريد.
      try {
        fbTrack("Lead", { email, phone: normalizeEgyptPhone(phone), content_name: "subscriber_game" });
        ttTrack("SubmitForm", { email, phone: normalizeEgyptPhone(phone), content_name: "subscriber_game" });
      } catch (_) {}
      // النسبة المعروضة تأتي من نتيجة السيرفر نفسها اللي تُحفظ للمشترك.
      if (body.gameScore !== null && body.gameScore !== undefined && Number.isFinite(Number(body.gameScore))) setRevealScore(Number(body.gameScore));
      persist({ subscribed: true, subscribedAt: Date.now(), subscribedEmail: email.toLowerCase().trim() });
      ownSubscribeRef.current = true;
      window.dispatchEvent(new Event("wind:subscribed"));
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  // زر «إظهار الخصم» مطفي حتى يكتمل رقم الهاتف 11 رقماً وبريد صحيح
  // وتتسجل كل التصويبات على السيرفر، فينور ويصبح قابلاً للضغط.
  const canReveal = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && Boolean(normalizeEgyptPhone(phone)) && shotSync === "idle";

  const shotLabel = finished
    ? `انتهت المحاولات · أحرزت ${arNum(score)} من ${arNum(GAME_ATTEMPTS)}`
    : `المحاولة ${arNum(attempts + 1)} من ${arNum(GAME_ATTEMPTS)}`;
  // رسالة الإخفاق ثابتة طول اللعب: لا تختفي ولا تتبدل بعدد الإحرازات.
  const pillText = `حتى مع الإخفاق، خصم ${arNum(game.missPercent)}٪ بانتظارك`;

  return (
    <div className="sg-overlay" role="dialog" aria-modal="true" aria-label="لعبة خصم الاشتراك">
      <style jsx>{`
        .sg-overlay { position: fixed; inset: 0; z-index: 120; background: rgba(0,0,0,.55);
          display: flex; align-items: center; justify-content: center; padding: 16px;
          overflow-y: auto; animation: sg-fade .3s ease both; }
        @keyframes sg-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes sg-rise { from { opacity: 0; transform: translateY(18px); }
          to { opacity: 1; transform: translateY(0); } }
        .sg-card { background: #FAF8F3; border: 1px solid #ece6d8; color: #111; width: 100%; max-width: 342px;
          border-radius: 28px; padding: 50px 16px 16px; position: relative;
          box-shadow: 0 8px 24px rgba(0,0,0,.08); font-family: 'Cairo', sans-serif;
          animation: sg-rise .35s ease both; }
        .sg-close { position: absolute; top: 6px; right: 6px; width: 44px; height: 44px;
          border-radius: 50%; background: transparent; color: #111; border: 0; font-size: 16px; cursor: pointer;
          display: flex; align-items: center; justify-content: center; line-height: 1; z-index: 2;
          font-family: inherit; }
        .sg-close:hover { background: rgba(17,17,17,.06); }
        .sg-title { text-align: center; color: #111; font-size: 17px; font-weight: 800; margin: 0; white-space: nowrap; }
        .sg-sub { text-align: center; color: #5f594d; font-size: 13px; margin: 6px 0 0; line-height: 1.5; }
        .sg-shots { display: flex; align-items: center; justify-content: center; gap: 14px; margin: 14px 0 4px; }
        .sg-dashes { display: inline-flex; gap: 8px; }
        .sg-dash { width: 26px; height: 3px; background: #d8d2c4; display: inline-block; }
        .sg-dash.on { background: #111; }
        .sg-shot-label { color: #5f594d; font-size: 11px; letter-spacing: 2px; }
        .sg-canvas { width: 100%; display: block; touch-action: none; cursor: grab; }
        .sg-progress { direction: rtl; height: 8px; background: #ece6d8; border-radius: 999px; overflow: hidden; margin: 4px 2px 10px; }
        .sg-progress-fill { height: 100%; background: linear-gradient(90deg,#EF8438,#E86A33);
          border-radius: 999px; transition: width .6s ease; }
        .sg-pill { background: #111; color: #fff; border-radius: 999px; text-align: center;
          padding: 9px; font-size: 13px; font-weight: 700; }
        .sg-btn { background: #111; color: #fff; border: 0; width: 100%; padding: 13px;
          border-radius: 999px; font-size: 16px; font-weight: 800; cursor: pointer; font-family: inherit; }
        .sg-btn:disabled { opacity: .55; cursor: default; }
        .sg-input { width: 100%; box-sizing: border-box; padding: 12px; margin-bottom: 10px;
          border: 1px solid #ccc; border-radius: 12px; font-size: 15px; font-family: inherit;
          text-align: right; background: #fff; }
        .sg-error { color: #b3261e; font-size: 13px; margin: 0 0 10px; text-align: center; }
        .sg-sync { color: #5f594d; font-size: 12px; text-align: center; margin: 10px 0 0; }
        .sg-sync-error { color: #b3261e; }
        .sg-sync-retry { background: none; border: 0; padding: 0; color: #111; font-family: inherit;
          font-size: 12px; font-weight: 700; text-decoration: underline; cursor: pointer; }
        .sg-win { font-size: 34px; font-weight: 900; margin: 4px 0; text-align: center; }
        .sg-form { margin-top: 16px; }
        .sg-end { text-align: center; padding: 12px 6px 10px; }
        .sg-end-kicker { color: #6b6559; font-size: 12px; letter-spacing: 2px; margin: 0 0 10px; }
        .sg-end-title { font-size: 24px; font-weight: 800; margin: 0 0 8px; }
        .sg-end-sub { color: #5f594d; font-size: 13px; line-height: 1.8; margin: 0 0 22px; }
        .sg-line-input { width: 100%; box-sizing: border-box; padding: 10px 2px; margin-bottom: 18px;
          border: 0; border-bottom: 1.5px solid #d8d2c4; background: transparent;
          font-size: 16px; font-family: inherit; text-align: right; color: #111; outline: none; }
        .sg-line-input:focus { border-bottom-color: #111; }
        .sg-reveal-btn { background: #111; color: #fff; border: 0; width: 100%; padding: 13px;
          border-radius: 999px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; }
        .sg-reveal-btn { transition: opacity .25s ease; }
        .sg-reveal-btn:disabled { opacity: .35; cursor: default; }
        .sg-consent { color: #6b6559; font-size: 11px; line-height: 1.8; margin: 14px 0 0; }
        .sg-percent { color: #E86A33; font-size: 52px; font-weight: 900; line-height: 1.1; margin: 0 0 6px; }
        .sg-shop-btn { background: #111; color: #fff; border: 0; width: 100%; padding: 13px;
          border-radius: 999px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; margin-top: 22px; }
        .sg-remind { text-align: center; padding: 36px 8px 22px; }
        .sg-remind-title { font-size: 20px; font-weight: 700; margin: 0; }
        .sg-remind-body { color: #5f594d; font-size: 13px; line-height: 1.7; margin: 12px 0 22px; }
        .sg-really { color: #6b6559; font-size: 12px; margin-top: 16px; cursor: pointer;
          text-decoration: underline; background: none; border: 0; font-family: inherit; }
        /* قصاصات السلة نفسها حرفياً من CartDrawer: نفس الكثافة والسرعة. */
        @keyframes offerConfettiFall {
          0% { opacity: 1; transform: translate3d(0, 0, 0); }
          76% { opacity: 0.95; }
          100% { opacity: 0; transform: translate3d(0, calc(108vh - var(--confetti-start-y)), 0); }
        }
        @keyframes offerConfettiSway {
          0%, 100% { translate: 0 0; }
          25% { translate: var(--confetti-sway) 0; }
          75% { translate: calc(0px - var(--confetti-sway)) 0; }
        }
        .offer-confetti-layer { position: fixed; inset: 0; z-index: 1100;
          overflow: hidden; pointer-events: none; }
        .offer-confetti-piece { position: absolute; top: var(--confetti-start-y);
          border-radius: 1px;
          animation: offerConfettiFall 3.25s linear both,
            offerConfettiSway var(--confetti-sway-duration) ease-in-out infinite;
          will-change: transform, translate, opacity; }
      `}</style>
      {celebration && (
        <div className="offer-confetti-layer" aria-hidden="true">
          {Array.from({ length: 84 }, (_, index) => (
            <span
              key={index}
              className="offer-confetti-piece"
              style={{
                left: `${(index * 73 + index * index * 17) % 100}%`,
                "--confetti-start-y": `${(index * 47 + index * index * 13) % 92}vh`,
                backgroundColor: [
                  "#E86A33",
                  "#EF8438",
                  "#FFB26B",
                  "#F5C518",
                  "#FAF8F3",
                  "#cfc7b4",
                  "#FFFFFF",
                  "#E86A33",
                ][(index * 5 + Math.floor(index / 3)) % 8],
                width: `${4 + ((index * 7) % 5)}px`,
                height: `${5 + ((index * 11) % 8)}px`,
                clipPath:
                  index % 4 === 0
                    ? "polygon(8% 0, 100% 0, 92% 100%, 0 100%)"
                    : "none",
                rotate: `${((index * 47) % 150) - 75}deg`,
                "--confetti-sway": `${((index * 19) % 35) + 18}px`,
                "--confetti-sway-duration": `${1.25 + (index % 6) * 0.12}s`,
              }}
            />
          ))}
        </div>
      )}
      <div className="sg-card" style={finished || done || reminder ? { padding: "50px 22px 26px" } : undefined}>
        <button className="sg-close" onClick={requestClose} aria-label="إغلاق">✕</button>
        {reminder && !done && (
          <div className="sg-remind">
            <p className="sg-remind-title">{finished ? "الخصم ما زال بانتظارك" : "لم تُكمل اللعب بعد"}</p>
            <p className="sg-remind-body">
              {finished
                ? "لقد أكملت اللعب، ولم يتبقَّ سوى تسجيل بياناتك لتفعيل الخصم والاستفادة منه عند إتمام طلبك."
                : "أكمل محاولاتك الثلاث لتحصل على الخصم، حتى مع الإخفاق في جميع المحاولات."}
            </p>
            <button className="sg-btn" onClick={() => setReminder(false)}>
              {finished ? "إكمال التسجيل" : "إكمال اللعب"}
            </button>
            <button className="sg-really" onClick={close}>لا، شكراً. إغلاق النافذة</button>
          </div>
        )}
        {done ? (
          <div className="sg-end">
            <p className="sg-end-kicker">مبروك</p>
            <p className="sg-percent">{arNum(counter)}٪</p>
            <p className="sg-end-title">تم تفعيل الخصم</p>
            <p className="sg-end-sub">سيتم تطبيق الخصم تلقائياً عند إتمام الطلب بنفس البريد الإلكتروني</p>
            <button className="sg-shop-btn" onClick={close}>ابدأ التسوق</button>
          </div>
        ) : !finished ? (
          // تبقى اللعبة مركّبة أثناء التذكير (مخفية فقط) حتى لا يتوقف
          // طيران كرة جارٍ عند الضغط على الإغلاق.
          <div style={reminder ? { display: "none" } : undefined}>
            <p className="sg-title">صوّب {arNum(GAME_ATTEMPTS)} مرات، احصل على خصم {arNum(game.percent)}٪</p>
            <p className="sg-sub">اسحب الكرة، تابع الخط المنقط،<br />ثم اتركها</p>
            {/* «المحاولة ١ من ٣» على اليمين في مكانها الأصلي، والشرط
                السوداء الصغيرة شمالها وأول واحدة متعلم عليها اليمين
                وتتقدم شمالاً مع كل محاولة. */}
            <div className="sg-shots" dir="rtl">
              <span className="sg-shot-label">{shotLabel}</span>
              <span className="sg-dashes" dir="rtl">
                {Array.from({ length: GAME_ATTEMPTS }, (_, i) => (
                  <span key={i} className={`sg-dash ${i <= attempts ? "on" : ""}`} />
                ))}
              </span>
            </div>
            <canvas ref={canvasRef} className="sg-canvas" width={816} height={1158} />
            <div className="sg-progress">
              <div className="sg-progress-fill" style={{ width: `${(score / GAME_ATTEMPTS) * 100}%` }} />
            </div>
            <div className="sg-pill">{pillText}</div>
          </div>
        ) : reminder ? null : (
          <div className="sg-end">
            <p className="sg-end-kicker">{score > 0 ? `أحرزت ${arNum(score)}/${arNum(GAME_ATTEMPTS)}` : `${arNum(score)} / ${arNum(GAME_ATTEMPTS)} سلة`}</p>
            <p className="sg-end-title">{score > 0 ? "خصمك الأقصى بانتظارك" : "الخصم جاهز"}</p>
            <p className="sg-end-sub">{score > 0 ? "أكمل بياناتك لإظهاره" : "أدخل بياناتك لإظهاره"}</p>
            <form onSubmit={submit}>
              <input className="sg-line-input" type="email" required placeholder="البريد الإلكتروني"
                value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <input className="sg-line-input" type="tel" required placeholder="رقم الهاتف"
                value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" dir="ltr" style={{ textAlign: "right" }} />
              {error && <p className="sg-error">{error}</p>}
              {shotSync === "saving" && (
                <p className="sg-sync">جارٍ تسجيل نتيجتك…</p>
              )}
              {shotSync === "failed" && (
                <p className="sg-sync sg-sync-error">
                  تعذر تسجيل إحدى محاولاتك.{" "}
                  <button type="button" className="sg-sync-retry" onClick={() => shotRecorderRef.current.retry()}>
                    إعادة المحاولة
                  </button>
                </p>
              )}
              <button className="sg-reveal-btn" type="submit" disabled={sending || !canReveal}>
                {sending ? "جارٍ التفعيل" : "إظهار الخصم"}
              </button>
              <p className="sg-consent">بإدخال بياناتك توافق على تلقي رسائل تسويقية. يمكنك إلغاء الاشتراك في أي وقت.</p>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
