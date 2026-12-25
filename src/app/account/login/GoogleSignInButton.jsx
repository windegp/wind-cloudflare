"use client";

// زرار جوجل. يختفي داخل متصفحات التطبيقات لأن جوجل ترفض الدخول منها.
import { useEffect, useRef, useState } from "react";
import { GOOGLE_CLIENT_ID } from "@/lib/googleIdToken";
import { isInAppBrowser } from "@/lib/inAppBrowser";

export default function GoogleSignInButton({ onCredential }) {
  const holder = useRef(null);
  const [hidden, setHidden] = useState(true);
  const callback = useRef(onCredential);
  callback.current = onCredential;

  useEffect(() => {
    if (isInAppBrowser(navigator.userAgent)) return;
    setHidden(false);
    const render = () => {
      if (!window.google?.accounts?.id || !holder.current) return;
      window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: (r) => callback.current(r.credential) });
      window.google.accounts.id.renderButton(holder.current, { theme: "outline", size: "large", width: 320, locale: "ar", text: "continue_with" });
      // كارت One Tap: يعرض إيميل حساب جوجل المفتوح حتى لأول مرة.
      window.google.accounts.id.prompt();
    };
    if (window.google?.accounts?.id) { render(); return; }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = render;
    document.head.appendChild(script);
  }, []);

  if (hidden) return null;
  return (
    <div className="mt-6">
      <p className="mb-4 text-center text-[12px] text-[#666]">أو</p>
      <div ref={holder} className="flex min-h-[44px] justify-center" />
    </div>
  );
}
