"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import {
  DELIVERY_STATUS_LABEL,
  formatCairoDate,
  formatCairoDateTime,
  formatCairoTime,
  deletePayloadFor,
  normalizePhoneForMatch,
  threadMatchesSearch,
  threadsRemovedByDelete,
  threadStatus,
} from "@/lib/whatsappReplies";
import { splitWhatsappLines } from "@/lib/whatsappTextFormat";
import {
  ChevronDown,
  MessageSquare,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "@/components/icons-extra";
import { Copy } from "@/components/icons";

export const dynamic = "force-dynamic";

// ردود واتساب — شاشة أدمن: محادثة واحدة لكل عميل (مفتاحها رقم
// الهاتف)، وكل رد أو تغيير حالة رسالة جوّه المحادثة. القائمة تعرض
// الاسم والرقم ومعاينة آخر رسالة وحالة المحادثة (آخر نية للعميل)
// وعدّاد الرسائل غير المقروءة. بالضغط على السهم تظهر تفاصيل الطلب
// والخيط الكامل وحالة التسليم، مع حذف فردي وجماعي، وصندوق رد عبر
// Cloud API (صلاحية orders.edit).
// المصدر: GET /api/admin/whatsapp/replies (صلاحية orders.view)؛
// الإرسال: POST /api/admin/whatsapp/reply.
// الصفحة محمية كمان من layout الأدمن عن طريق ROUTE_PERMISSIONS
// في src/lib/rbac.js.
//
// ملاحظات عن البيانات (انظر docs/whatsapp-webhook.md):
// - الاسم والطلب مستدل عليهما من رقم الهاتف (أحدث طلب لذلك الهاتف)؛
//   فقد يختلف الطلب المعروض إذا كان للعميل عدة طلبات.
// - الرسالة الصادرة تُعرض كفقاعة واتساب بنص القالب المعتمد كاملًا،
//   معاد بناؤه من الطلب المرتبط (رقم الطلب والإجمالي) — انظر
//   reconstructOutgoing في src/lib/whatsappReplies.js؛ واللغة
//   مستدلة من زر الرد، والعربية افتراضيًا. بلا طلب مرتبط (رسائل
//   تجريبية مثلاً) تظل الرسالة الصادرة ملخصًا واقعيًا، لأن النص
//   الدقيق غير محفوظ في أي مكان.
// - الرسائل المرسلة يدويًا من تطبيق واتساب لا تترك سجلًا، فلا تظهر
//   لها بطاقة "في انتظار الرد" — تلك البطاقات للرسائل المرسلة عبر
//   Cloud API فقط.

const FILTERS = [
  { key: "all", label: "الكل" },
  { key: "waiting", label: "في انتظار الرد" },
  { key: "confirm", label: "تم التأكيد" },
  { key: "cancel", label: "تم الإلغاء" },
  { key: "reschedule", label: "تغيير الموعد" },
  { key: "test", label: "رسائل تجريبية" },
];

function formatMoney(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return `${Number(value).toLocaleString("en-EG")} جنيهًا`;
}

function statusPillClass(key) {
  switch (key) {
    case "confirm":
      return "bg-green-100 text-green-800";
    case "cancel":
      return "bg-red-100 text-red-800";
    case "waiting":
      return "bg-amber-100 text-amber-800";
    case "reschedule":
      return "bg-blue-100 text-blue-800";
    default:
      return "bg-gray-100 text-gray-700";
  }
}

function countLabel(count) {
  if (count === 1) return "محادثة واحدة";
  if (count === 2) return "محادثتان";
  return `${count} محادثات`;
}

// علامات التسليم في ذيل الفقاعة الصادرة، كما في واتساب: علامة
// واحدة رمادية عند الإرسال، وعلامتان رماديتان عند التسليم،
// وعلامتان زرقاوان عند القراءة؛ ولا علامة بلا حالة تسليم.
function DeliveryTicks({ status }) {
  if (status === "sent") {
    return (
      <span className="wa-ticks" title="تم الإرسال">
        <svg width="14" height="12" viewBox="0 0 20 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m1 6.5 3.5 3.5L11 3" />
        </svg>
      </span>
    );
  }
  if (status === "delivered" || status === "read") {
    return (
      <span
        className={`wa-ticks${status === "read" ? " wa-read" : ""}`}
        title={status === "read" ? "تم التسليم والقراءة" : "تم التسليم"}
      >
        <svg width="18" height="12" viewBox="0 0 20 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m1 6.5 3.5 3.5L11 3" />
          <path d="m8 9.5 1 1L15.5 4" />
        </svg>
      </span>
    );
  }
  return null;
}

function OutgoingFoot({ status, statusReceivedAt }) {
  return (
    <div className="wa-foot">
      <span>
        {status
          ? `${DELIVERY_STATUS_LABEL[status] || status}${
              statusReceivedAt
                ? ` · ${formatCairoTime(statusReceivedAt)}`
                : ""
            }`
          : "حالة التسليم غير معروفة — لا يوجد سجل تسليم لهذه الرسالة."}
      </span>
      <DeliveryTicks status={status} />
    </div>
  );
}

// صندوق الرد على العميل داخل البطاقة المفتوحة: textarea + زر
// إرسال فقط — Enter سطر جديد (مثل واتساب)، ولا إرسال بالـ Enter
// عمدًا حتى لا يُرسل رد بالخطأ. النص يبقى في الصندوق عند الخطأ
// لإعادة المحاولة أو النسخ.
const REPLY_MAX_LENGTH = 4096;

const REPLY_ERROR_TEXT = {
  outside_24h_window:
    "انتهت مهلة الرد (24 ساعة) — لا يمكن إرسال رسالة نصية حرة الآن. يُرجى إرسال رسالة تأكيد جديدة إلى العميل بالقالب المعتمد أولًا؛ فتُعاد المحادثة إلى وضعها المفتوح عند ردّه عليها.",
  whatsapp_not_configured:
    "الرد غير مفعّل بعد — لم يُضَف مفتاح واتساب إلى الخادم.",
  invalid_text: "يُرجى كتابة نص لا يقل عن حرف واحد ولا يزيد على 4096 حرفًا.",
  conversation_not_found:
    "تعذّر العثور على هذه المحادثة — يُرجى تحديث الصفحة والمحاولة مرة أخرى.",
  invalid_phone: "رقم هاتف هذه المحادثة غير صالح.",
  meta_error: "تعذّر الوصول إلى واتساب — يُرجى المحاولة مرة أخرى.",
  meta_unreachable: "تعذّر الوصول إلى واتساب — يُرجى المحاولة مرة أخرى.",
  reply_rate_limited:
    "تم تجاوز عدد الردود المسموح به في الدقيقة. يُرجى المحاولة بعد قليل.",
  reply_in_flight:
    "جارٍ إرسال هذا الرد. يُرجى الانتظار قليلًا وتحديث الصفحة قبل المحاولة مرة أخرى.",
};

function ReplyBox({ conversation, onSent }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  // مفتاح المحاولة: بيتولّد مرة ويتعاد استخدامه لو الإرسال فشل، فأي
  // إعادة محاولة بعد timeout ما بتبعتش نفس الرسالة مرتين. بيتصفّر
  // لما النص يتغيّر أو الإرسال ينجح.
  const sendIdRef = useRef(null);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    if (!sendIdRef.current) {
      sendIdRef.current =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    setSending(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/whatsapp/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // المعرّف اللي بيتبعت هو مستند حقيقي في whatsappReplies أو
          // whatsappStatuses (المحادثة مفتاحية بالرقم، فمش صالح للخادم).
          conversationId: conversation.replyTargetId || conversation.id,
          text: body,
          sendId: sendIdRef.current,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok)
        throw new Error(json.error || `status ${res.status}`);
      sendIdRef.current = null;
      onSent(conversation.id, json.message, json.stored);
      setText("");
    } catch (e) {
      const code = e && e.message ? e.message : "";
      setError(
        REPLY_ERROR_TEXT[code] || "تعذّر الإرسال، يُرجى المحاولة مرة أخرى.",
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-3">
      <label
        htmlFor={`wa-reply-${conversation.id}`}
        className="block text-sm font-bold text-gray-500 mb-1.5"
      >
        الرد على العميل
      </label>
      <textarea
        id={`wa-reply-${conversation.id}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          sendIdRef.current = null;
        }}
        maxLength={REPLY_MAX_LENGTH}
        rows={3}
        disabled={sending}
        placeholder="اكتب ردك إلى العميل…"
        aria-label="الرد على العميل"
        className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-[#202223] outline-none focus:border-[#008060] disabled:opacity-50 placeholder:text-gray-400"
      />
      <div className="flex items-center gap-2 mt-2">
        <button
          onClick={send}
          disabled={sending || !text.trim()}
          className="px-4 py-2 bg-[#008060] text-white rounded-xl text-sm font-bold hover:bg-[#006b52] disabled:opacity-50"
        >
          {sending ? "جارٍ الإرسال…" : "إرسال"}
        </button>
        <span className="text-xs text-gray-400">
          {text.length} / {REPLY_MAX_LENGTH}
        </span>
      </div>
      {error && (
        <p className="mt-2 text-sm font-bold text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

async function copyText(value, onDone) {
  const text = String(value || "");
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    try {
      const el = document.createElement("textarea");
      el.value = text;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    } catch {
      return;
    }
  }
  onDone(text);
}

// الرقم كما يُقرأ ويُنسخ: الصيغة المحلية 01xxxxxxxxx مهما كانت الصيغة
// الواصلة من واتساب (20… / 0020… / 2001…)، فيبقى صالحًا للاتصال
// والبحث بنفس الشكل.
function displayPhone(conv) {
  return normalizePhoneForMatch(conv?.phone || "") || conv?.phone || "";
}

export default function WhatsappRepliesPage() {
  const [conversations, setConversations] = useState([]);
  const [canDelete, setCanDelete] = useState(false);
  const [canReply, setCanReply] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [archivedThreads, setArchivedThreads] = useState([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  // تبويب القائمة: المحادثات المفتوحة أو المؤرشفة. الأرشفة عرض فقط،
  // ولا تحذف أي سجل — المؤرشفة تفضل كاملة ومتاحة في البحث.
  const [tab, setTab] = useState("open");
  const [expanded, setExpanded] = useState(() => new Set());
  const [selected, setSelected] = useState(() => new Set());
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!deleteTarget) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !deleting) setDeleteTarget(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [deleteTarget, deleting]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/whatsapp/replies", {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok)
        throw new Error(json.error || `status ${res.status}`);
      setConversations(Array.isArray(json.threads) ? json.threads : []);
      setArchivedThreads(Array.isArray(json.archived) ? json.archived : []);
      // الحذف والرد متاحان فقط لمن يملك orders.edit
      // (مالك/أدمن/موظف طلبات). الافتراضي إخفاء: أي فشل أو غياب
      // للحقل = بلا أدوات حذف وبلا صندوق رد.
      setCanDelete(json.canDelete === true);
      setCanReply(json.canReply === true);
    } catch (e) {
      setError(e && e.message ? e.message : "تعذّر تحميل المحادثات");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const waiting = conversations.filter(
      (c) => threadStatus(c).key === "waiting",
    ).length;
    const confirmed = conversations.filter((c) => c.state === "confirm").length;
    const unread = conversations.filter((c) => (c.unread || 0) > 0).length;
    return { total: conversations.length, waiting, confirmed, unread };
  }, [conversations]);

  // البحث يشمل المؤرشفة دائمًا، حتى وهي خارج القائمة الافتراضية.
  const searching = query.trim().length > 0;
  const visible = useMemo(() => {
    const q = query.trim();
    const source = q
      ? [...conversations, ...archivedThreads]
      : tab === "archived"
        ? archivedThreads
        : conversations;
    return source.filter((conv) => {
      if (filter === "test" && !conv.isTest) return false;
      if (filter !== "all" && filter !== "test") {
        if (threadStatus(conv).key !== filter) return false;
      }
      return threadMatchesSearch(conv, q);
    });
  }, [conversations, archivedThreads, tab, query, filter]);

  // فتح المحادثة = آخر قراءة لها: العدّاد يتصفّر محليًا فورًا،
  // والعلامة تُحفظ على الخادم لكل الفريق (whatsappReads). فشل الحفظ
  // لا يعطّل الصفحة؛ العدّاد يرجع مع أول تحديث لو لم تُكتب العلامة.
  const markRead = useCallback(async (conv) => {
    if (!conv || !conv.phone || !(conv.unread > 0)) return;
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, unread: 0 } : c)),
    );
    try {
      await adminFetch("/api/admin/whatsapp/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: conv.phone }),
      });
    } catch {
      // تتحدث مع أول تحميل تالٍ
    }
  }, []);

  const toggleExpand = useCallback(
    (conv) => {
      const id = conv.id;
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
          markRead(conv);
        }
        return next;
      });
    },
    [markRead],
  );

  const toggleSelect = useCallback((id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAllVisible = useCallback(() => {
    setSelected((prev) => {
      const next = new Set(prev);
      const allSelected =
        visible.length > 0 && visible.every((c) => next.has(c.id));
      if (allSelected) visible.forEach((c) => next.delete(c.id));
      else visible.forEach((c) => next.add(c.id));
      return next;
    });
  }, [visible]);

  // إلحاق الرد المرسل بالمحادثة فورًا (بلا تحديث للصفحة): فقاعة
  // صادرة جديدة في الخيط. لو لم يُحفظ السجل (stored: false) يُنبَّه
  // بذلك — الرسالة وصلت للعميل، لكنها لن تظهر بعد تحديث الصفحة.
  const appendSentReply = useCallback((conversationId, message, stored) => {
    setConversations((prev) =>
      prev
        .map((c) =>
          c.id === conversationId
            ? {
                ...c,
                messages: [
                  ...(c.messages || []),
                  {
                    kind: "out",
                    id: message.id,
                    at: message.sentAt,
                    text: message.text,
                    status: null,
                    statusReceivedAt: null,
                    sentBy: message.sentBy,
                  },
                ],
                lastMessage: {
                  kind: "out",
                  preview: String(message.text || "").replace(/\s+/g, " ").trim(),
                  at: message.sentAt,
                },
                activityMs: Date.parse(message.sentAt || "") || c.activityMs,
              }
            : c,
        )
        .sort((a, b) => (b.activityMs || 0) - (a.activityMs || 0)),
    );
    setToast(
      stored === false
        ? "أُرسلت الرسالة ولكن لم تُحفَظ — يُرجى تحديث الصفحة."
        : "تم إرسال الرد.",
    );
  }, []);

  const doDelete = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    // التحديد ممكن يشمل محادثات في تاب المؤرشف، فبناخد من القائمتين
    // مع بعض بدل القائمة المفتوحة بس.
    const targets =
      deleteTarget.kind === "bulk"
        ? [...conversations, ...archivedThreads].filter((c) =>
            selected.has(c.id),
          )
        : [deleteTarget.conversation];
    // المحادثة الواحدة ممكن تحمل عشرات السجلات (ردود + حالات)، فبنبعت
    // كل سجلات المحادثة. محادثة "في انتظار الرد" ملهاش رد خالص،
    // فسجلاتها في contextIds و statusIds بس — ولازم تتحذف برضه.
    const { ids, contextIds, statusIds } = deletePayloadFor(targets);
    if (!ids.length && !contextIds.length && !statusIds.length) {
      setDeleteTarget(null);
      return;
    }
    setDeleting(true);
    try {
      const res = await adminFetch("/api/admin/whatsapp/replies", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, contextIds, statusIds }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok)
        throw new Error(json.error || `status ${res.status}`);
      // الصفحة مفهرسة بمعرّف المحادثة (رقم الهاتف)، مش بمعرّف المستند،
      // فبنشيل الصفوف بمعرّف المحادثة اللي السيرفر رجّعه. والمؤرشف
      // بيتفلتر كمان، وإلا المحادثة تفضل في تاب المؤرشف وعدّاده.
      const removed = threadsRemovedByDelete(targets, {
        threads: json.threads,
        deletedDocs: json.deletedDocs,
      });
      setConversations((prev) => prev.filter((c) => !removed.has(c.id)));
      setArchivedThreads((prev) => prev.filter((c) => !removed.has(c.id)));
      setSelected((prev) => {
        const next = new Set(prev);
        removed.forEach((id) => next.delete(id));
        return next;
      });
      setExpanded((prev) => {
        const next = new Set(prev);
        removed.forEach((id) => next.delete(id));
        return next;
      });
      const removedCount = removed.size || targets.length;
      setToast(
        removedCount === 1
          ? "تم حذف المحادثة."
          : `تم حذف ${countLabel(removedCount)}.`,
      );
    } catch {
      setToast("تعذّر الحذف، حاول مرة أخرى.");
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }, [deleteTarget, deleting, conversations, archivedThreads, selected]);

  const allVisibleSelected =
    visible.length > 0 && visible.every((c) => selected.has(c.id));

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
              رسائل تأكيد الطلبات وردود العملاء عليها، وكل رد مرتبط بصاحبه
              وطلبه. يظهر اسم العميل وحالة الرد في القائمة، ويمكن الضغط على
              السهم بجانب الاسم لعرض تفاصيل الطلب والمحادثة، وإمكانية
              الرد على العميل من داخلها.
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

      {!loading && !error && (conversations.length > 0 || archivedThreads.length > 0) && (
        <div className="grid grid-cols-3 gap-3 mb-5">
          <div className="bg-white rounded-2xl border border-gray-200 p-4">
            <p className="text-2xl font-black text-[#202223]">
              {stats.total}
            </p>
            <p className="text-sm text-gray-500">إجمالي المحادثات</p>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-4">
            <p className="text-2xl font-black text-amber-700">
              {stats.waiting}
            </p>
            <p className="text-sm text-gray-500">في انتظار الرد</p>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-4">
            <p className="text-2xl font-black text-green-700">
              {stats.confirmed}
            </p>
            <p className="text-sm text-gray-500">تم التأكيد</p>
          </div>
        </div>
      )}

      {!loading && !error && (conversations.length > 0 || archivedThreads.length > 0) && (
        <div className="bg-white rounded-2xl border border-gray-200 p-4 mb-4">
          <div
            className="flex gap-2 mb-3"
            role="tablist"
            aria-label="قائمة المحادثات"
          >
            {[
              { key: "open", label: `المفتوحة (${conversations.length})` },
              { key: "archived", label: `المؤرشف (${archivedThreads.length})` },
            ].map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`px-3 py-1.5 rounded-full text-sm font-bold border ${
                  tab === t.key
                    ? "bg-[#008060] text-white border-[#008060]"
                    : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3">
            <Search size={16} className="text-gray-400 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث برقم الهاتف أو رقم الطلب…"
              aria-label="ابحث برقم الهاتف أو رقم الطلب"
              className="flex-1 min-w-0 bg-transparent py-2.5 text-sm outline-none placeholder:text-gray-400"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                aria-label="مسح البحث"
                className="text-gray-400 hover:text-gray-600 shrink-0"
              >
                <X size={16} />
              </button>
            )}
          </div>
          <div
            className="flex flex-wrap gap-2 mt-3"
            role="group"
            aria-label="تصفية حسب الحالة"
          >
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={`px-3 py-1.5 rounded-full text-sm font-bold border ${
                  filter === f.key
                    ? "bg-[#202223] text-white border-[#202223]"
                    : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {!loading && !error && canDelete && selected.size > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200 p-3 mb-4 flex flex-wrap items-center gap-3">
          <span className="text-sm font-bold text-[#202223]">
            تم تحديد {countLabel(selected.size)}
          </span>
          <button
            onClick={toggleSelectAllVisible}
            className="text-sm font-bold text-gray-600 underline"
          >
            {allVisibleSelected ? "إلغاء تحديد الكل" : "تحديد الكل"}
          </button>
          <span className="flex-1" />
          <button
            onClick={() =>
              setDeleteTarget({ kind: "bulk", count: selected.size })
            }
            className="flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded-xl text-sm font-bold hover:bg-red-700"
          >
            <Trash2 size={16} />
            حذف المحدد
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="px-3 py-2 text-sm font-bold text-gray-600 hover:text-gray-800"
          >
            إلغاء التحديد
          </button>
        </div>
      )}

      {loading && (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 flex items-center justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-[#202223]"></div>
        </div>
      )}

      {!loading && error && (
        <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
          <p className="text-red-600 font-bold mb-1">تعذّر تحميل المحادثات</p>
          <p className="text-sm text-gray-500" dir="ltr">
            {error}
          </p>
        </div>
      )}

      {!loading && !error && conversations.length === 0 && archivedThreads.length === 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center">
          <p className="font-bold text-[#202223] mb-1">
            لا توجد محادثات بعد
          </p>
          <p className="text-sm text-gray-500">
            عندما يرد عميل على رسالة تأكيد طلب ستظهر محادثته هنا.
          </p>
        </div>
      )}

      {!loading && !error && searching && (
        <p className="text-xs text-gray-500 mb-3">
          نتائج البحث تشمل المحادثات المؤرشفة أيضًا.
        </p>
      )}

      {!loading && !error && (conversations.length > 0 || archivedThreads.length > 0) && visible.length === 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center">
          <p className="font-bold text-[#202223] mb-1">
            لا توجد نتائج مطابقة
          </p>
          <p className="text-sm text-gray-500">
            جرّب رقم هاتف أو رقم طلب آخر، أو غيّر عامل التصفية.
          </p>
        </div>
      )}

      {!loading && !error && visible.length > 0 && (
        <div className="space-y-3">
          {visible.map((conv) => {
            const isOpen = expanded.has(conv.id);
            const status = threadStatus(conv);
            const initial = (conv.customerName || "").trim().charAt(0) || "؟";
            const headerLabel = conv.customerName
              ? `عرض تفاصيل ${conv.customerName}`
              : "عرض التفاصيل";
            return (
              <article
                key={conv.id}
                className="bg-white rounded-2xl border border-gray-200 overflow-hidden"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isOpen}
                  aria-label={headerLabel}
                  onClick={() => toggleExpand(conv)}
                  onKeyDown={(e) => {
                    // تجاهل لوحة المفاتيح عندما يكون التركيز على
                    // عنصر تفاعلي داخل السطر (مربع التحديد أو زر
                    // النسخ) — مسافة مربع التحديد لا يجب أن تفتح
                    // البطاقة أيضًا.
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleExpand(conv);
                    }
                  }}
                  className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50"
                >
                  {canDelete && (
                    <span
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(conv.id)}
                        onChange={() => toggleSelect(conv.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={
                          conv.customerName
                            ? `تحديد محادثة ${conv.customerName}`
                            : "تحديد هذه المحادثة"
                        }
                        className="w-5 h-5 accent-[#008060] cursor-pointer"
                      />
                    </span>
                  )}
                  <span className="w-10 h-10 rounded-full bg-[#008060] text-white flex items-center justify-center font-black text-lg shrink-0">
                    {initial}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-[#202223]">
                        {conv.customerName || "اسم غير معروف"}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-bold text-xs ${statusPillClass(status.key)}`}
                      >
                        {status.label}
                      </span>
                      {conv.isTest && (
                        <span className="px-2 py-0.5 rounded-lg bg-gray-100 text-gray-600 font-bold text-xs">
                          تجريبية
                        </span>
                      )}
                      {conv.archived && (
                        <span className="px-2 py-0.5 rounded-lg bg-gray-100 text-gray-600 font-bold text-xs">
                          مؤرشف
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-2 mt-0.5">
                      <span
                        className="text-sm text-gray-500 font-bold"
                        dir="ltr"
                      >
                        {displayPhone(conv) || "—"}
                      </span>
                      {displayPhone(conv) && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            copyText(displayPhone(conv), (v) =>
                              setToast(`تم النسخ: ${v}`),
                            );
                          }}
                          aria-label="نسخ رقم الهاتف"
                          title="نسخ رقم الهاتف"
                          className="text-gray-400 hover:text-gray-600"
                        >
                          <Copy size={14} />
                        </button>
                      )}
                      {conv.order?.label && (
                        <span className="text-sm text-gray-500">
                          · {conv.order.label}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-2 mt-1 text-sm text-gray-500 min-w-0">
                      <span className="truncate">
                        {conv.lastMessage?.preview || "لا توجد رسائل بعد"}
                      </span>
                      <span className="shrink-0 text-xs text-gray-400">
                        {conv.lastMessage?.at
                          ? formatCairoDateTime(conv.lastMessage.at)
                          : ""}
                      </span>
                    </span>
                  </span>
                  {conv.unread > 0 && (
                    <span
                      className="shrink-0 min-w-6 h-6 px-1.5 rounded-full bg-[#008060] text-white text-xs font-black flex items-center justify-center"
                      aria-label={`${conv.unread} رسالة غير مقروءة`}
                      title={`${conv.unread} رسالة غير مقروءة`}
                    >
                      {conv.unread}
                    </span>
                  )}
                  <span
                    className={`w-8 h-8 rounded-full border border-gray-200 flex items-center justify-center text-gray-500 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  >
                    <ChevronDown size={18} />
                  </span>
                </div>

                {isOpen && (
                  <div className="border-t border-gray-100 px-4 py-4">
                    <div className="grid gap-4 min-[761px]:grid-cols-[1fr_1.15fr]">
                    {conv.order ? (
                      <section>
                        <div className="flex items-center gap-2 mb-2">
                          <h3 className="font-black text-[#202223]">
                            الطلب {conv.order.label}
                          </h3>
                          {conv.order.number != null && (
                            <button
                              onClick={() =>
                                copyText(
                                  String(conv.order.number),
                                  (v) => setToast(`تم النسخ: ${v}`),
                                )
                              }
                              aria-label="نسخ رقم الطلب"
                              title="نسخ رقم الطلب"
                              className="text-gray-400 hover:text-gray-600"
                            >
                              <Copy size={14} />
                            </button>
                          )}
                        </div>
                        {conv.order.items.length > 0 && (
                          <ul className="space-y-1.5 mb-2">
                            {conv.order.items.map((item, i) => (
                              <li
                                key={i}
                                className="flex items-baseline justify-between gap-3 text-sm"
                              >
                                <span className="text-[#202223]">
                                  {item.baseName || item.name}
                                  {item.variant && (
                                    <span className="text-gray-500">
                                      {" "}
                                      · {item.variant}
                                    </span>
                                  )}
                                  <span className="text-gray-500">
                                    {" "}
                                    · الكمية: {item.quantity}
                                  </span>
                                </span>
                                <span className="text-gray-600 font-bold whitespace-nowrap">
                                  {item.lineTotal != null
                                    ? formatMoney(item.lineTotal)
                                    : "—"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="text-sm font-black text-[#202223]">
                          الإجمالي {formatMoney(conv.order.total)}
                        </p>
                        <p className="text-sm text-gray-600">
                          طريقة الدفع: {conv.order.paymentMethod}
                        </p>
                        {conv.order.address && (
                          <p className="text-sm text-gray-600">
                            العنوان: {conv.order.address}
                          </p>
                        )}
                        {conv.order.createdAt && (
                          <p className="text-sm text-gray-500">
                            تاريخ الطلب:{" "}
                            {formatCairoDate(conv.order.createdAt)}
                          </p>
                        )}
                      </section>
                    ) : (
                      <section className="bg-gray-50 rounded-xl border border-gray-200 p-3">
                        <p className="text-sm font-bold text-[#202223] mb-1">
                          لا يوجد طلب مرتبط بهذه المحادثة
                        </p>
                        <p className="text-sm text-gray-500">
                          لم يُعثر على طلب بهذا الهاتف ضمن أحدث الطلبات؛
                          الاسم والطلب يُستدل عليهما من رقم الهاتف.
                        </p>
                      </section>
                    )}

                    <section className="wa-chat" aria-label="المحادثة">
                      <h3 className="wa-chat-title">المحادثة</h3>
                      <div className="wa-thread">
                        {conv.messages.length === 0 && (
                          <div className="wa-awaiting">
                            لا توجد رسائل في هذه المحادثة بعد.
                          </div>
                        )}
                        {conv.messages.map((message, index) => {
                          const previous = conv.messages[index - 1];
                          const day = message.at
                            ? formatCairoDate(message.at)
                            : null;
                          const showDay =
                            day &&
                            (!previous?.at ||
                              formatCairoDate(previous.at) !== day);
                          const key = message.id || `${index}`;
                          if (message.kind === "out") {
                            return (
                              <React.Fragment key={key}>
                                {showDay && <div className="wa-day">{day}</div>}
                                <div className="wa-bubble wa-out">
                                  <div className="wa-from">WIND Shopping</div>
                                  {message.outgoing ? (
                                    <>
                                      <p className="wa-tpl-head">
                                        {message.outgoing.header}
                                      </p>
                                      <p className="wa-tpl-lines">
                                        {message.outgoing.body}
                                      </p>
                                      <div
                                        className="wa-tpl-btns"
                                        aria-hidden="true"
                                      >
                                        {message.outgoing.buttons.map(
                                          (label, i) => (
                                            <span
                                              key={label}
                                              className={
                                                message.outgoing.tapped === i
                                                  ? "wa-tapped"
                                                  : undefined
                                              }
                                            >
                                              {label}
                                            </span>
                                          ),
                                        )}
                                      </div>
                                    </>
                                  ) : (
                                    <p className="wa-tpl-lines">
                                      {/* سطر مغلّف بنجمتين مفردتين زي
                                          واتساب = عريض، ومن غير النجمات.
                                          باقي السطور زي ما هي حرفيًا،
                                          والفواصل بينها محفوظة (pre-line). */}
                                      {splitWhatsappLines(
                                        message.text ||
                                          message.summary ||
                                          "رسالة تأكيد الطلب",
                                      ).map((line, index) => (
                                        <React.Fragment key={index}>
                                          {index > 0 ? "\n" : null}
                                          {line.bold ? (
                                            <strong>{line.text}</strong>
                                          ) : (
                                            line.text
                                          )}
                                        </React.Fragment>
                                      ))}
                                    </p>
                                  )}
                                  <OutgoingFoot
                                    status={message.status}
                                    statusReceivedAt={message.statusReceivedAt}
                                  />
                                </div>
                              </React.Fragment>
                            );
                          }
                          return (
                            <React.Fragment key={key}>
                              {showDay && <div className="wa-day">{day}</div>}
                              <div className="wa-bubble wa-in">
                                <div className="wa-from">العميل</div>
                                <p>
                                  <span className="wa-reply-word">
                                    {message.word || message.text || "—"}
                                  </span>
                                </p>
                                {message.at && (
                                  <div className="wa-foot">
                                    <span>
                                      {formatCairoDateTime(message.at)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </React.Fragment>
                          );
                        })}
                      </div>
                      {!conv.messages.some((m) => m.kind === "in") && (
                        <p className="wa-delivery-note">
                          أُرسلت الرسالة، ولم يرد العميل بعد.
                        </p>
                      )}
                      {canReply && (
                        <ReplyBox conversation={conv} onSent={appendSentReply} />
                      )}
                    </section>
                    </div>

                    <div className="flex items-start justify-between gap-3 mt-4">
                      <p className="text-xs text-gray-400">
                        الاسم والطلب مستدل عليهما من رقم الهاتف؛ فقد يختلف
                        الطلب المعروض إذا كان للعميل عدة طلبات.
                      </p>
                      {canDelete && (
                        <button
                          onClick={() =>
                            setDeleteTarget({ kind: "single", conversation: conv })
                          }
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-red-600 hover:bg-red-50 rounded-xl shrink-0"
                        >
                          <Trash2 size={15} />
                          حذف
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              deleteTarget.kind === "bulk"
                ? "تأكيد حذف المحادثات المحددة"
                : "تأكيد حذف المحادثة"
            }
            className="bg-white rounded-2xl border border-gray-200 p-6 max-w-md w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-black text-lg text-[#202223] mb-2">
              {deleteTarget.kind === "bulk"
                ? `حذف ${countLabel(deleteTarget.count)}؟`
                : "حذف هذه المحادثة؟"}
            </h2>
            <p className="text-sm text-gray-600 mb-5">
              {deleteTarget.kind === "bulk"
                ? `سيتم حذف ${countLabel(deleteTarget.count)} نهائيًا، بما فيها الردود وسجلات التسليم. لا يمكن التراجع عن الحذف.`
                : `سيتم حذف محادثة «${deleteTarget.conversation.customerName || deleteTarget.conversation.from || "بدون اسم"}» نهائيًا، بما فيها الرد وسجل التسليم. لا يمكن التراجع عن الحذف.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 bg-white border border-gray-200 rounded-xl text-sm font-bold text-[#202223] hover:bg-gray-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                onClick={doDelete}
                disabled={deleting}
                className="px-4 py-2 bg-red-600 text-white rounded-xl text-sm font-bold hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "جارٍ الحذف…" : "نعم، احذف"}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 right-4 left-4 sm:left-auto bg-[#202223] text-white text-sm font-bold rounded-xl px-4 py-3 shadow-lg z-50">
          {toast}
        </div>
      )}

      <p className="text-xs text-gray-400 mt-6">
        جميع الأوقات المعروضة بتوقيت القاهرة.
      </p>
    </div>
  );
}
