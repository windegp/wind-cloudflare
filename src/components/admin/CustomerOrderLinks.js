"use client";

// ============================================
// 🔗 لوحة ربط الطلبات بالحساب — داخل صفحة العملاء
// ============================================
//
// المرحلة ٢ من ربط الطلبات: الموظف (مالك أو أدمن، صلاحية customers.edit)
// يربط طلبًا بحساب عميل أو يفكّ الربط، بسبب مكتوب إلزامي.
// كل حركة تمرّ على الخادم: `/api/admin/customers/{id}/links`.
// الصفحة لا تكتب في `WindOrderLinks` ولا في السجل مباشرة أبدًا.
//
// القراءة (عرض الرابط والسجل) بصلاحية customers.view، فالموظف الذي لا يملك
// الربط يرى الحالة ولا يرى الأزرار معطّلة بلا سبب: يراها ويُرفض له التنفيذ
// من الخادم.

import { useState } from "react";
import { adminFetch } from "@/lib/adminFetch";

export default function CustomerOrderLinks({ customerId }) {
  const [orderId, setOrderId] = useState("");
  const [reason, setReason] = useState("");
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const call = async (action) => {
    setError("");
    setNotice("");
    if (!customerId) { setError("اختر عميلًا أولًا."); return; }
    if (!orderId.trim()) { setError("رقم الطلب مطلوب."); return; }
    if (!reason.trim()) { setError("السبب مطلوب."); return; }
    setBusy(true);
    try {
      const response = await adminFetch(`/api/admin/customers/${encodeURIComponent(customerId)}/links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: orderId.trim(), action, reason: reason.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) {
        setError(body.message || "تعذر تنفيذ الحركة. راجع رقم الطلب والسبب.");
      } else {
        setState(body);
        setNotice(action === "link" ? "تم ربط الطلب بالحساب." : "تم فكّ ربط الطلب.");
      }
    } catch (_) {
      setError("تعذر الاتصال بالخادم. لم يُغيَّر شيء.");
    } finally {
      setBusy(false);
    }
  };

  const load = async () => {
    setError("");
    setNotice("");
    if (!customerId || !orderId.trim()) { setError("اختر عميلًا وأدخل رقم الطلب."); return; }
    setBusy(true);
    try {
      const response = await adminFetch(`/api/admin/customers/${encodeURIComponent(customerId)}/links?orderId=${encodeURIComponent(orderId.trim())}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) setError("تعذر قراءة حالة الربط.");
      else setState(body);
    } catch (_) {
      setError("تعذر الاتصال بالخادم.");
    } finally {
      setBusy(false);
    }
  };

  const link = state?.link || null;
  const rows = state?.audit?.rows || [];
  const chain = state?.audit?.chain || null;

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 mb-6" dir="rtl">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-black text-[#202223]">ربط طلب بحساب</h2>
        <span className="text-[10px] text-gray-400">يُسجَّل كل ربط وفكّ في سجل لا يُعدَّل</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input
          value={orderId}
          onChange={(event) => setOrderId(event.target.value)}
          placeholder="رقم الطلب (WIND-D-…)"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          dir="ltr"
        />
        <input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="السبب (مطلوب)"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
        />
        <div className="flex gap-2">
          <button type="button" onClick={load} disabled={busy} className="flex-1 bg-white border border-gray-300 text-gray-700 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50">
            عرض الحالة
          </button>
          <button type="button" onClick={() => call("link")} disabled={busy} className="flex-1 bg-[#008060] text-white rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50">
            ربط
          </button>
          <button type="button" onClick={() => call("unlink")} disabled={busy} className="flex-1 bg-white border border-red-300 text-red-600 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50">
            فكّ الربط
          </button>
        </div>
      </div>

      {error ? <p className="text-xs text-red-600 font-bold mt-3">{error}</p> : null}
      {notice ? <p className="text-xs text-[#008060] font-bold mt-3">{notice}</p> : null}

      {state ? (
        <div className="mt-3 text-xs text-[#202223]">
          {link ? (
            <p>
              الحالة: <strong>{link.state === "linked" ? "مرتبط" : "غير مرتبط"}</strong>
              {link.accountPhone ? <> — الحساب: <span dir="ltr">{link.accountPhone}</span></> : null}
              {link.method ? <> — الطريقة: {link.method}</> : null}
            </p>
          ) : (
            <p>لا يوجد رابط لهذا الطلب.</p>
          )}
          {chain ? (
            <p className={chain.ok ? "text-[#008060]" : "text-red-600"}>
              {chain.ok ? `سلسلة السجل سليمة (${chain.count || 0} صفوف).` : `السلسلة مكسورة عند الصف ${chain.brokenAt} (${chain.reason}).`}
            </p>
          ) : null}
          {rows.length ? (
            <ul className="mt-2 space-y-1">
              {rows.map((row) => (
                <li key={row.id} className="border-t border-gray-100 pt-1">
                  <span className="font-mono" dir="ltr">#{row.seq} {row.action}</span> — {row.method} — {row.at} — {row.reason || "بلا سبب"}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
