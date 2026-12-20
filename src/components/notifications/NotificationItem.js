"use client";

import { useState } from "react";
import { formatNotificationTime, typeMeta } from "@/lib/notifications";
import { iconForType } from "@/components/notifications/notificationIcons";

// كارت الإشعار — يُستخدم في بانل الجرس وفي المعاينة الحية داخل لوحة الأدمن،
// فالمعاينة دايمًا مطابقة للشكل الحقيقي.
export default function NotificationItem({
  notification,
  unread = false,
  onOpen = null,
  preview = false,
  now = Date.now(),
}) {
  const [copied, setCopied] = useState(false);
  const meta = typeMeta(notification?.type);
  const Icon = iconForType(notification?.type);
  const code = notification?.discountCode || "";
  const hasLink = !!notification?.ctaUrl && !!notification?.ctaLabel;
  const clickable = !preview && (!!onOpen || hasLink);

  const copyCode = async (event) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleKey = (event) => {
    if (!clickable) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen?.(notification);
    }
  };

  return (
    <div
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? () => onOpen?.(notification) : undefined}
      onKeyDown={handleKey}
      aria-label={clickable ? notification.title : undefined}
      className={[
        "relative flex w-full gap-3 p-4 text-right transition-colors",
        unread ? "bg-[#FAF7F1]" : "bg-white",
        clickable ? "cursor-pointer hover:bg-[#F7F3EC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1A1A1A]/30" : "",
      ].join(" ")}
      dir="rtl"
    >
      {unread && (
        <span
          aria-hidden="true"
          className="absolute left-3 top-4 h-2 w-2 rounded-full bg-[#E11D2E]"
        />
      )}

      <span
        className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: `${meta.color}14`, color: meta.color }}
        aria-hidden="true"
      >
        <Icon size={18} strokeWidth={1.5} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className={`text-[13.5px] leading-6 text-[#111] ${unread ? "font-black" : "font-semibold"}`}>
            {notification.title}
          </h4>
          {notification.pinned && (
            <span className="rounded-full bg-[#1A1A1A] px-2 py-0.5 text-[9px] font-black text-white">مثبّت</span>
          )}
          <span className="text-[10px] font-bold text-[#9A9A9A]">{meta.label}</span>
        </div>

        <p className="mt-1 whitespace-pre-line text-[12.5px] leading-6 text-[#555]">{notification.body}</p>

        {notification.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={notification.imageUrl}
            alt=""
            className="mt-2 max-h-40 w-full rounded-lg border border-[#EFEFEF] object-cover"
          />
        ) : null}

        {notification.type === "game" && notification.game ? (
          <div className="mt-2 rounded-lg border border-[#F0E7D8] bg-[#FDFBF7] px-3 py-2 text-[11.5px] font-bold text-[#6B5A3E]">
            الجائزة: {prizeLabel(notification.game)}
          </div>
        ) : null}

        {code ? (
          <button
            type="button"
            onClick={copyCode}
            className="mt-2 inline-flex items-center gap-2 rounded-lg border border-[#1A1A1A] px-3 py-1.5 text-[11px] font-black text-[#1A1A1A] transition-colors hover:bg-[#1A1A1A] hover:text-white"
          >
            <span>{copied ? "تم النسخ" : "انسخ الكود"}</span>
            <bdi dir="ltr" className="tracking-widest">{code}</bdi>
          </button>
        ) : null}

        {hasLink && !preview ? (
          <span className="mt-2 inline-block text-[11.5px] font-black text-[#E11D2E] underline">
            {notification.ctaLabel}
          </span>
        ) : null}

        <div className="mt-2 text-[10.5px] font-semibold text-[#A0A0A0]">
          {formatNotificationTime(notification.startsAt, now)}
        </div>
      </div>
    </div>
  );
}

function prizeLabel(game) {
  const value = Number(game.value) || 0;
  if (game.prizeType === "percent") return `خصم ${value}%`;
  if (game.prizeType === "fixed") return `خصم ${value} ج.م`;
  if (game.prizeType === "product") return "منتج مجاني";
  if (game.prizeType === "product_discount") return `خصم ${value} ج.م على منتج`;
  return "";
}
