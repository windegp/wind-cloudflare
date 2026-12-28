"use client";

// ============================================
// 🔵 زر «المتابعة بحساب Google»
// ============================================
//
// زر بتصميمنا إحنا، مش إطار بيرسمه سكربت جوجل: الإطار الفاضي كان بيختفي لما
// السكربت يتأخر أو الكومبوننت يتعمل له remount. هنا:
//   - الزر موجود دايمًا (مفيش حالة «مخفي»).
//   - سكربت Google Identity Services بيتحمّل مرة واحدة ويتم إعادة المحاولة.
//   - الضغط بيشغّل الفلو برمجيًا (prompt)، مفيش رسم داخل حاوية.
//   - لو السكربت ما اتحمّلش خالص، الزر بيفضل ظاهر وبيحاول تاني ويقول للعميل
//     إن الخدمة مش متاحة بدل ما يعرض صندوقًا فاضيًا.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { GOOGLE_CLIENT_ID } from "@/lib/googleIdToken";

const MESSAGE_UNAVAILABLE = "تعذّر تحميل خدمة Google الآن. حاول مرة أخرى، أو أكمل بالبريد ورقم الهاتف.";
const MESSAGE_BLOCKED = "متصفح التطبيق لا يدعم الدخول بحساب Google. أكمل بالبريد ورقم الهاتف.";

let gisPromise = null;

/** يحمّل سكربت GIS مرة واحدة، مع إعادة محاولة واستقصاء لو الـonload ما جاش. */
function loadGis() {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (api) => { if (!settled) { settled = true; resolve(api || null); } };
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

export default function GoogleSignInButton({ onCredential, label = "المتابعة بحساب Google" }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;
  const initialized = useRef(false);

  // تهيئة GIS مرة واحدة عند التحميل — والزر نفسه ظاهر من أول لحظة.
  useEffect(() => {
    let alive = true;
    loadGis().then((api) => {
      if (!alive || !api || initialized.current) return;
      initialized.current = true;
      api.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (response) => {
          if (response?.credential) callbackRef.current?.(response.credential);
        },
      });
    });
    return () => { alive = false; };
  }, []);

  const start = useCallback(async () => {
    setMessage("");
    if (typeof navigator !== "undefined" && isInAppBrowserAgent(navigator.userAgent)) {
      setMessage(MESSAGE_BLOCKED);
      return;
    }
    setBusy(true);
    const api = await loadGis();
    if (!api) {
      setBusy(false);
      setMessage(MESSAGE_UNAVAILABLE);
      return;
    }
    try {
      if (!initialized.current) {
        initialized.current = true;
        api.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (response) => {
            if (response?.credential) callbackRef.current?.(response.credential);
          },
        });
      }
      api.prompt((notification) => {
        setBusy(false);
        if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
          setMessage(MESSAGE_UNAVAILABLE);
        }
      });
    } catch {
      setBusy(false);
      setMessage(MESSAGE_UNAVAILABLE);
    }
  }, []);

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={start}
        disabled={busy}
        aria-label={label}
        data-google-action="signin"
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#D9D9D9] bg-white px-4 text-[15px] font-bold text-[#1F2937] shadow-sm transition hover:border-[#1D4ED8] hover:bg-[#F8FAFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] active:bg-[#EEF3FF] disabled:opacity-60"
      >
        <span aria-hidden="true" className="text-[16px] font-bold text-[#1D4ED8]">G</span>
        <span>{busy ? "جارٍ فتح Google…" : label}</span>
      </button>
      {message ? <p role="alert" className="text-[12px] leading-6 text-[#B23B3B]">{message}</p> : null}
    </div>
  );
}
