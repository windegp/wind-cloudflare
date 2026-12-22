"use client";

// زر «إخفاء من قائمتي» مع خطوة تأكيد قبل التنفيذ.
// لا يحذف شيئًا: ينادي /api/account/orders/hide، والخادم يكتب إخفاءً وصفّ تدقيق.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export default function HideOrderButton({ orderId, hidden = false }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const submit = async () => {
    setError("");
    try {
      const response = await fetch("/api/account/orders/hide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, hidden: !hidden }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) {
        setError(hidden ? "تعذر إظهار الطلب. حاول مرة أخرى." : "تعذر إخفاء الطلب. حاول مرة أخرى.");
        return;
      }
      setConfirming(false);
      startTransition(() => router.refresh());
    } catch (_) {
      setError(hidden ? "تعذر إظهار الطلب. حاول مرة أخرى." : "تعذر إخفاء الطلب. حاول مرة أخرى.");
    }
  };

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex min-h-[32px] items-center whitespace-nowrap px-1 text-[12px] text-[#8A8078] underline underline-offset-4 hover:text-[#1A1A1A]"
      >
        {hidden ? "إظهار في قائمتي" : "إخفاء من قائمتي"}
      </button>
    );
  }

  return (
    <div className="w-full rounded-xl border border-[#E8E4DF] bg-[#FAF9F6] p-3 text-[12px] leading-6 text-[#3A332E]">
      <p className="font-semibold">{hidden ? "إظهار الطلب في قائمتك؟" : "إخفاء الطلب من قائمتك؟"}</p>
      <p className="mt-1 text-[#6B625B]">
        {hidden
          ? "سيظهر هذا الطلب في قائمتك من جديد. لا يتغيّر شيء في الطلب نفسه."
          : "سيختفي هذا الطلب من قائمتك وحدها. لا يُحذف من المتجر ولا تتغيّر حالته، ويمكن إظهاره لاحقًا من قسم الطلبات المخفية."}
      </p>
      {error ? <p className="mt-2 text-red-600">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={pending}
          className="rounded-lg bg-[#1A1A1A] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
        >
          {pending ? "جارٍ التنفيذ…" : hidden ? "نعم، أظهر الطلب" : "نعم، أخفِ الطلب"}
        </button>
        <button
          type="button"
          onClick={() => { setConfirming(false); setError(""); }}
          className="rounded-lg border border-[#E0DCD6] px-3 py-1.5 text-[12px] font-semibold text-[#3A332E]"
        >
          إلغاء
        </button>
      </div>
    </div>
  );
}
