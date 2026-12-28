"use client";

// ============================================
// 🔵 زر «المتابعة بحساب Google»
// ============================================
//
// قبل كده كنا بنرسم زر بتصميمنا وبنشغّل الفلو بـ`prompt()` (Google One Tap).
// One Tap بيتخطّى أو ما بيتعرضش في حالات كتير (اترفض قبل كده، كوكيز طرف تالت
// مقفولة، FedCM، أو المستخدم مش داخل جوجل في المتصفح)، وساعتها الكود كان
// بيعرض «تعذّر تحميل خدمة Google» مع إن السكربت اتحمّل تمام. وكمان الحالة
// `busy` كانت بتفضل عالقة على «جارٍ فتح Google…» لو المستخدم قفل النافذة.
//
// الحل: بنستخدم زر جوجل الرسمي (`renderButton`) اللي بيرسم علامة Google
// الرسمية وبيشغّل نافذة OAuth مباشرة، مش One Tap. ولو السكربت ما اتحمّلش
// خالص، بنعرض زر بديل بعلامة Google الرسمية ورسالة صادقة.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { GOOGLE_CLIENT_ID } from "@/lib/googleIdToken";

const MESSAGE_UNAVAILABLE = "تعذّر تحميل خدمة Google الآن. حاول مرة أخرى، أو أكمل بالبريد ورقم الهاتف.";
const MESSAGE_BLOCKED = "متصفح التطبيق لا يدعم الدخول بحساب Google. أكمل بالبريد ورقم الهاتف.";
const MESSAGE_TRY_AGAIN = "لم تكتمل عملية الدخول بـ Google. جرّب مرة أخرى، أو أكمل بالبريد ورقم الهاتف.";

let gisPromise = null;

/** يحمّل سكربت GIS مرة واحدة، ويفكّ الكاش لو فشل عشان المحاولة الجاية تنجح. */
function loadGis() {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (api) => {
      if (settled) return;
      settled = true;
      // فشل التحميل ما يتخزّنش: كل ضغطة جديدة بتحاول من جديد.
      if (!api) gisPromise = null;
      resolve(api || null);
    };
    const poll = setInterval(() => {
      if (window.google?.accounts?.id) { clearInterval(poll); finish(window.google.accounts.id); }
    }, 200);
    const stop = () => clearInterval(poll);
    setTimeout(() => { stop(); finish(window.google?.accounts?.id || null); }, 8000);

    const existing = document.getElementById("gsi-client-script");
    if (existing) {
      existing.addEventListener("load", () => { stop(); finish(window.google?.accounts?.id || null); });
      existing.addEventListener("error", () => { stop(); finish(null); });
      return;
    }
    const script = document.createElement("script");
    script.id = "gsi-client-script";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => { stop(); finish(window.google?.accounts?.id || null); };
    script.onerror = () => { stop(); finish(null); };
    document.head.appendChild(script);
  });
  return gisPromise;
}

export function isInAppBrowserAgent(userAgent = "") {
  return /FBAN|FBAV|Instagram|Line\/|WhatsApp|Twitter|TikTok|Snapchat|MicroMessenger/i.test(String(userAgent));
}

/** علامة Google الرسمية (الأربعة ألوان) — نفس اللي في زر جوجل المعتمد. */
export function GoogleMark({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function GoogleSignInButton({ onCredential, label = "المتابعة بحساب Google" }) {
  const holderRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;

  // تهيئة واحدة، وزر رسمي في الحاوية. مفيش prompt() ومفيش One Tap.
  useEffect(() => {
    let alive = true;
    loadGis().then((api) => {
      if (!alive) return;
      if (!api || typeof api.renderButton !== "function" || !holderRef.current) {
        setMessage(MESSAGE_UNAVAILABLE);
        return;
      }
      try {
        api.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (response) => {
            if (response?.credential) callbackRef.current?.(response.credential);
          },
        });
        // نفس عرض زر الدخول الأساسي بالظبط: بناخد عرض الحاوية كما هي
        // (جوجل نفسها بتحدّد الحد الأقصى ٤٠٠ بكسل).
        const width = Math.max(200, holderRef.current.offsetWidth || 320);
        api.renderButton(holderRef.current, {
          type: "standard", theme: "outline", size: "large", text: "continue_with",
          shape: "rectangular", logo_alignment: "center", locale: "ar", width,
        });
        setReady(true);
        setMessage("");
      } catch {
        setMessage(MESSAGE_UNAVAILABLE);
      }
    });
    return () => { alive = false; };
  }, []);

  // ضغط الزر البديل (لو الرسمي ما ظهرش): نفس النافذة، ومن غير حالة عالقة.
  const start = useCallback(async () => {
    setMessage("");
    if (typeof navigator !== "undefined" && isInAppBrowserAgent(navigator.userAgent)) {
      setMessage(MESSAGE_BLOCKED);
      return;
    }
    const api = await loadGis();
    if (!api) { setMessage(MESSAGE_UNAVAILABLE); return; }
    try {
      api.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (response) => { if (response?.credential) callbackRef.current?.(response.credential); },
      });
      api.prompt((notification) => {
        if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) setMessage(MESSAGE_TRY_AGAIN);
      });
    } catch {
      setMessage(MESSAGE_UNAVAILABLE);
    }
  }, []);

  return (
    <div className="space-y-2" data-google-action="signin">
      {/* الحاوية ظاهرة دائمًا (بلا display:none) عشان عرضها الحقيقي يوصل
          لجوجل وقت الرسم، فتطلع بنفس عرض زر الدخول بالظبط. */}
      <div ref={holderRef} className="flex w-full justify-center [&>div]:w-full" />
      {ready ? null : (
        <button
          type="button"
          onClick={start}
          aria-label={label}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#D9D9D9] bg-white px-4 text-[15px] font-bold text-[#1F2937] shadow-sm transition hover:border-[#1D4ED8] hover:bg-[#F8FAFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] active:bg-[#EEF3FF]"
        >
          <GoogleMark />
          <span>{label}</span>
        </button>
      )}
      {message ? <p role="alert" className="text-[12px] leading-6 text-[#B23B3B]">{message}</p> : null}
    </div>
  );
}
