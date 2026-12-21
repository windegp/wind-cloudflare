"use client";

import { useState } from "react";
import { formatNotificationTime, typeMeta } from "@/lib/notifications";
import { Check, Copy } from "@/components/icons-extra";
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
      setTimeout(() => setCopied(false), 1000);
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
        // group + الطبقة الشفافة تحت: تأثير الهوفر والضغط بقى أسود شفاف فوق
        // لون الصف نفسه، مش لون بيج ثابت كان بيدّي نفس شكل خلفية «غير مقروء»
        // فمكانش فيه أي فرق باين لما الإشعار يتقرأ والماوس لسه عليه.
        "group relative flex w-full gap-3 p-4 text-right transition-colors duration-150",
        unread ? "bg-[#FCFAF6]" : "bg-white",
        clickable ? "cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1A1A1A]/30" : "",
      ].join(" ")}
      dir="rtl"
    >
      {clickable && (
        <span
          aria-hidden="true"
          data-notif-hover
          className="pointer-events-none absolute inset-0 bg-black opacity-0 transition-opacity duration-150 group-hover:opacity-[0.04] group-active:opacity-[0.08]"
        />
      )}

      {unread && (
        <span
          aria-hidden="true"
          data-notif-unread-dot
          className="absolute left-3 top-4 h-2 w-2 rounded-full bg-[#E11D2E] transition-opacity duration-150"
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
            <span className="rounded-full bg-[#EFEFEF] px-2 py-0.5 text-[9px] font-black text-[#5A5A5A]">مثبّت</span>
          )}
          <span className="text-[10px] font-bold text-[#9A9A9A]">{meta.label}</span>
        </div>

        <div className="mt-2 flex items-start gap-3">
          {notification.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={notification.imageUrl}
              alt=""
              loading="lazy"
              className="h-16 w-16 shrink-0 rounded-lg border border-[#EFEFEF] object-cover"
            />
          ) : null}
          <p className="min-w-0 flex-1 whitespace-pre-line text-[12.5px] leading-6 text-[#555]">{notification.body}</p>
        </div>

        {notification.type === "game" && notification.game ? (
          <div className="mt-3 rounded-lg border border-[#F0E7D8] bg-[#FDFBF7] px-3 py-2 text-[11.5px] font-bold text-[#6B5A3E]">
            الجائزة: {prizeLabel(notification.game)}
          </div>
        ) : null}

        {(code || (hasLink && !preview)) && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {code ? (
              <button
                type="button"
                onClick={copyCode}
                aria-label={copied ? `تم نسخ الكود ${code}` : `نسخ الكود ${code}`}
                title={copied ? "تم النسخ" : "نسخ الكود"}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E2E2] bg-white px-2.5 py-1.5 text-[#555] transition-colors hover:border-[#1A1A1A] hover:text-[#1A1A1A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1A1A1A]/30"
              >
                <bdi dir="ltr" className="text-[11.5px] font-black tracking-[0.18em]">{code}</bdi>
                {copied
                  ? <Check size={13} strokeWidth={2.6} className="text-green-600" aria-hidden="true" />
                  : <Copy size={13} strokeWidth={1.8} aria-hidden="true" />}
              </button>
            ) : null}
            {hasLink && !preview ? (
              <span className="text-[11.5px] font-black text-[#E11D2E] underline">
                {notification.ctaLabel}
              </span>
            ) : null}
          </div>
        )}

        <div className="mt-3 text-[10.5px] font-semibold text-[#A0A0A0]">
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
