"use client";

// ============================================
// 🧪 TEST MODE TOGGLE — فتح/قفل نافذة الطلبات التجريبية
// ============================================
//
// بيقرأ الحالة من /api/admin/test-mode (أدمن بس) ويفتح/يقفل النافذة.
// النافذة بتقفل لوحدها بعد 30 دقيقة، والزر هنا بيقفلها فورًا في أي وقت.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import { DEFAULT_TEST_IDENTITIES } from "@/lib/testMode";

function formatRemaining(ms) {
  const total = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export default function TestModeToggle() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(DEFAULT_TEST_IDENTITIES.phone);
  const [email, setEmail] = useState(DEFAULT_TEST_IDENTITIES.email);
  const [remaining, setRemaining] = useState(0);
  const timerRef = useRef(null);

  const applyStatus = useCallback((data) => {
    const next = {
      active: Boolean(data?.active),
      enabledUntil: Number(data?.enabledUntil) || 0,
      hasPhoneIdentity: Boolean(data?.hasPhoneIdentity),
      hasEmailIdentity: Boolean(data?.hasEmailIdentity),
    };
    setStatus(next);
    setRemaining(next.active ? next.enabledUntil - Date.now() : 0);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await adminFetch("/api/admin/test-mode");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setError(data?.message || "تعذر قراءة حالة وضع التجربة.");
        return;
      }
      setError("");
      applyStatus(data);
    } catch {
      setError("تعذر الاتصال بالسيرفر.");
    }
  }, [applyStatus]);

  useEffect(() => {
    load();
  }, [load]);

  // عدّاد تنازلي محلي: بيعتمد على enabledUntil اللي جاي من السيرفر.
  useEffect(() => {
    if (!status?.active) return undefined;
    const tick = () => setRemaining(Math.max(0, status.enabledUntil - Date.now()));
    tick();
    timerRef.current = setInterval(tick, 1000);
    return () => clearInterval(timerRef.current);
  }, [status]);

  const run = useCallback(
    async (action) => {
      setBusy(true);
      setError("");
      try {
        const res = await adminFetch("/api/admin/test-mode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action === "arm" ? { action, phone, email } : { action }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          setError(data?.message || "تعذر تنفيذ العملية.");
          return;
        }
        applyStatus(data);
        setOpen(false);
      } catch {
        setError("تعذر الاتصال بالسيرفر.");
      } finally {
        setBusy(false);
      }
    },
    [applyStatus, email, phone],
  );

  const active = Boolean(status?.active) && remaining > 0;

  return (
    <div className="w-full sm:w-auto rounded-xl border border-gray-200 bg-white px-3 py-2 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs font-bold ${active ? "text-amber-700" : "text-gray-500"}`}>
          وضع التجربة
        </span>
        {active ? (
          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-black text-amber-800" dir="ltr">
            {formatRemaining(remaining)}
          </span>
        ) : (
          <span className="text-[11px] font-semibold text-gray-400">مقفول</span>
        )}
        {active ? (
          <button
            type="button"
            onClick={() => run("close")}
            disabled={busy}
            className="whitespace-nowrap rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-100 disabled:opacity-60"
          >
            قفل الآن
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            disabled={busy}
            className="whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-60"
          >
            تشغيل ٣٠ دقيقة
          </button>
        )}
      </div>

      {open && !active ? (
        <div className="mt-2 space-y-2 border-t border-gray-100 pt-2">
          <div className="flex flex-col gap-1.5 sm:flex-row">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="تليفون التجربة"
              dir="ltr"
              className="w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-gray-400"
            />
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="إيميل التجربة"
              dir="ltr"
              className="w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-gray-400"
            />
          </div>
          <p className="text-[11px] text-gray-500">
            الطلبات اللي بتتعمل بالهوية دي خلال النافذة بتتعلّم «تجربة» وبتتخطى Meta وTikTok وGA والعدادات.
          </p>
          <button
            type="button"
            onClick={() => run("arm")}
            disabled={busy}
            className="w-full rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60"
          >
            {busy ? "جاري التشغيل…" : "تشغيل وضع التجربة"}
          </button>
        </div>
      ) : null}

      {error ? <p className="mt-1.5 text-[11px] font-semibold text-red-600">{error}</p> : null}
    </div>
  );
}
