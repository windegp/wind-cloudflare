"use client";

// زر تسجيل الخروج: ينادي المسار الموجود DELETE /api/account ثم يعيد التوجيه
// إلى صفحة الدخول. لا يكتب شيئًا سوى إنهاء الجلسة عبر المسار الرسمي.

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/account", { method: "DELETE" });
    } catch {
      // حتى لو فشل النداء، نعيد التوجيه: الصفحة ستكتشف غياب الجلسة بنفسها.
    }
    router.replace("/account/login");
  }

  return (
    <button
      type="button"
      onClick={logout}
      disabled={busy}
      className="rounded-full border border-[#1A1A1A] px-5 py-2 text-[14px] font-semibold text-[#1A1A1A] disabled:opacity-50"
    >
      {busy ? "جارٍ تسجيل الخروج…" : "تسجيل الخروج"}
    </button>
  );
}
