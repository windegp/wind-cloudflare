"use client";

// زر إخفاء/إظهار طلب من صفحة الحساب.
//
// الفرض كله على السيرفر (`/api/account/orders/hide`): الزر بيبعت الطلب فقط،
// والقائمة اللي بترجع بعد `router.refresh()` هي اللي بتحدد الظاهر — مفيش أي
// إخفاء في المتصفح. وبياخد خطوتين تأكيد زي بقية إجراءات الحساب.

import { useState } from "react";
import { useRouter } from "next/navigation";

const MESSAGES = {
  signed_out: "انتهت الجلسة. أعد تسجيل الدخول.",
  order_not_verifiable: "تعذّر التحقق من ملكية الطلب الآن.",
  not_found: "لم يعد الطلب موجودًا.",
  forbidden: "هذا الطلب لا يخص حسابك.",
  conflict: "تغيّر الطلب. حدّث الصفحة وحاول مرة أخرى.",
  write_failed: "تعذّر الحفظ الآن. حاول بعد قليل.",
  default: "تعذّر إتمام العملية الآن. حاول بعد قليل.",
};

export default function HideOrderButton({ orderId, hiddenRef, hidden = true }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/orders/hide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(hidden ? { orderId, hidden: true } : { hiddenRef, hidden: false }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        setError(MESSAGES[body?.error] || MESSAGES.default);
        setConfirming(false);
        return;
      }
      setConfirming(false);
      router.refresh();
    } catch {
      setError(MESSAGES.default);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => (confirming ? submit() : setConfirming(true))}
        className="inline-flex min-h-[34px] items-center rounded-lg border border-[#D9D9D9] bg-white px-3 text-[12px] font-bold text-[#3A332E] transition hover:border-[#1D4ED8] hover:bg-[#F8FAFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] disabled:opacity-60"
      >
        {busy ? "جارٍ الحفظ…" : confirming ? (hidden ? "تأكيد الإخفاء" : "تأكيد الإظهار") : (hidden ? "إخفاء الطلب" : "إظهار")}
      </button>
      {confirming && !busy && (
        <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-[#E8E4DF] bg-white px-2 py-1 text-[11px] font-bold text-[#6B625B] transition hover:border-[#B23B3B] hover:text-[#B23B3B] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B23B3B]">
          إلغاء
        </button>
      )}
      {error && <span role="alert" className="text-[11px] font-bold text-[#B23B3B]">{error}</span>}
    </span>
  );
}
