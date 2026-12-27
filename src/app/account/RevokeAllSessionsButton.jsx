"use client";
// إبطال كل جلسات الحساب: خطوة تأكيد واحدة، وبعدها كل الأجهزة (وده الجهاز)
// بتخرج. النص فصحى ومقصود إنه واضح عن المصير.
import React, { useState } from "react";

export default function RevokeAllSessionsButton() {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");

  async function revoke() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/sessions", { method: "DELETE" });
      if (!response.ok) throw new Error("failed");
      window.location.href = "/account/login";
    } catch {
      setError("تعذّر إنهاء الجلسات. حاول مرة أخرى.");
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <div className="mt-3">
      {confirming ? (
        <div className="flex gap-2">
          <button type="button" onClick={revoke} disabled={busy}
            className="flex-1 rounded-xl bg-[#B23B3B] px-4 py-2 text-[13px] font-bold text-white disabled:opacity-60">
            {busy ? "جارٍ الإنهاء…" : "تأكيد: أنهِ كل الجلسات"}
          </button>
          <button type="button" onClick={() => setConfirming(false)} disabled={busy}
            className="rounded-xl border border-[#E0E0E0] px-4 py-2 text-[13px] font-bold text-[#111]">
            إلغاء
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}
          className="w-full rounded-xl border border-[#E0E0E0] px-4 py-2 text-[13px] font-bold text-[#B23B3B]">
          تسجيل الخروج من جميع الأجهزة
        </button>
      )}
      <p className="mt-2 text-[12px] text-[#6B7280]">
        ينهي الجلسات على كل الأجهزة، بما فيها هذا الجهاز.
      </p>
      {error ? <p className="mt-2 text-[12px] font-bold text-[#B23B3B]">{error}</p> : null}
    </div>
  );
}
