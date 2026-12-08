"use client";

import React, { useCallback, useEffect, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import { MessageSquare, RefreshCw } from "@/components/icons-extra";

export const dynamic = "force-dynamic";

// ردود واتساب — شاشة أدمن تعرض آخر ردود العملاء على رسايل تأكيد
// الطلب (تأكيد/إلغاء أو رسالة نصية)، من نفس الـ endpoint اللي بيخدم
// الأدمن: GET /api/admin/whatsapp/replies (صلاحية orders.view).
// الصفحة نفسها محمية كمان من layout الأدمن عن طريق
// ROUTE_PERMISSIONS في src/lib/rbac.js.

function shortId(value) {
  if (!value) return "—";
  const s = String(value);
  return s.length > 22 ? `${s.slice(0, 22)}…` : s;
}

function formatTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("ar-EG", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function WhatsappRepliesPage() {
  const [replies, setReplies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/whatsapp/replies", {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || `status ${res.status}`);
      setReplies(Array.isArray(json.replies) ? json.replies : []);
    } catch (e) {
      setError(e && e.message ? e.message : "تعذر تحميل الردود");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div dir="rtl">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 bg-white rounded-xl border border-gray-200 flex items-center justify-center">
            <MessageSquare className="text-[#008060]" size={22} />
          </div>
          <div>
            <h1 className="text-xl font-black text-[#202223]">ردود واتساب</h1>
            <p className="text-sm text-gray-500">
              ردود العملاء على رسايل تأكيد الطلب — الأحدث أولاً (آخر 50)
            </p>
          </div>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-xl text-sm font-bold text-[#202223] hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw size={16} />
          تحديث
        </button>
      </div>

      {loading && (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 flex items-center justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-[#202223]"></div>
        </div>
      )}

      {!loading && error && (
        <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
          <p className="text-red-600 font-bold mb-1">تعذر تحميل الردود</p>
          <p className="text-sm text-gray-500" dir="ltr">{error}</p>
        </div>
      )}

      {!loading && !error && replies.length === 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center">
          <p className="font-bold text-[#202223] mb-1">لسه مفيش ردود</p>
          <p className="text-sm text-gray-500">
            لما عميل يرد على رسالة تأكيد طلب هتظهر هنا.
          </p>
        </div>
      )}

      {!loading && !error && replies.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-500 border-b border-gray-200">
                  <th className="text-right font-bold px-4 py-3">الوقت</th>
                  <th className="text-right font-bold px-4 py-3">الهاتف</th>
                  <th className="text-right font-bold px-4 py-3">الرد</th>
                  <th className="text-right font-bold px-4 py-3">القصد</th>
                  <th className="text-right font-bold px-4 py-3">الرسالة</th>
                </tr>
              </thead>
              <tbody>
                {replies.map((reply) => {
                  const key = reply._id || reply.id || `${reply.from}-${reply.receivedAt}`;
                  const answer = reply.buttonText || reply.text || "—";
                  const intent = reply.intent || null;
                  return (
                    <tr key={key} className="border-b border-gray-100 last:border-0">
                      <td className="px-4 py-3 text-gray-500 whitespace-nowrap">
                        {formatTime(reply.receivedAt)}
                      </td>
                      <td className="px-4 py-3 font-bold whitespace-nowrap" dir="ltr">
                        {reply.from || "—"}
                      </td>
                      <td className="px-4 py-3">{answer}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {intent === "confirm" && (
                          <span className="px-2 py-1 rounded-lg bg-green-100 text-green-800 font-bold text-xs">
                            تأكيد
                          </span>
                        )}
                        {intent === "cancel" && (
                          <span className="px-2 py-1 rounded-lg bg-red-100 text-red-800 font-bold text-xs">
                            إلغاء
                          </span>
                        )}
                        {intent === "reschedule" && (
                          <span className="px-2 py-1 rounded-lg bg-amber-100 text-amber-800 font-bold text-xs">
                            تغيير الموعد
                          </span>
                        )}
                        {!intent && <span className="text-gray-400">—</span>}
                      </td>
                      <td
                        className="px-4 py-3 text-gray-500"
                        dir="ltr"
                        title={reply.contextId ? `معرّف رسالة التأكيد: ${reply.contextId}` : ""}
                      >
                        {shortId(reply.contextId)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
