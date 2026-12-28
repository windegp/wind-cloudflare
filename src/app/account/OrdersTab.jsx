// ============================================
// 🧾 تبويب الطلبات — مطابق لموكاب المالك
// ============================================
//
// بطاقة لكل طلب: الرقم والحالة، التاريخ، طريقة الدفع، شريط أربع مراحل،
// المنتجات، سطور الفاتورة، ثم «تتبع الشحنة» و«إعادة الطلب».
// وتحتها «قد يعجبك أيضًا» ثم «تسوق الآن».
//
// مكوّن سيرفر: كل البيانات جايه مع الصفحة، ومفيش قراءة عند الرسم.
// الحالات الاستثنائية (طلب معتّم، تعذّر قراءة، مفيش طلبات) لكل واحدة
// عرضها الخاص، وما بيتحولش أي حقل ناقص لصفر.

import React from "react";
import Link from "next/link";
import Icon from "./icons";
import HideOrderButton from "./HideOrderButton";
import ReorderButton from "./ReorderButton";
import { formatDate, formatMoney } from "./accountFormat";
import {
  ORDER_STEPS,
  completedSteps,
  invoiceLines,
  itemMeta,
  lineTotal,
  paymentLabel,
  reorderLines,
  statusView,
  totalLabel,
  trackingHref,
  visibleOrders,
} from "./accountOrdersView";

const BADGE = {
  wait: "bg-[#FDF1D7] text-[#7A4B00]",
  done: "bg-[#E3F3E6] text-[#1B5E20]",
};

function StatusBadge({ order }) {
  const { label, tone } = statusView(order);
  const icon = tone === "done" ? "check" : "clock";
  return (
    <span className={`inline-flex items-center gap-1 rounded-2xl px-3 py-1 text-[12px] font-bold ${BADGE[tone]}`}>
      <Icon name={icon} className="h-3.5 w-3.5" />
      {label}
    </span>
  );
}

function Steps({ order }) {
  const done = completedSteps(order);
  return (
    <div className="my-4 grid grid-cols-4">
      {ORDER_STEPS.map((step, index) => {
        const on = index < done;
        return (
          <div
            key={step.key}
            className={`relative text-center text-[12px] ${on ? "font-bold text-[#111]" : "text-[#666]"}`}
          >
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={`absolute right-[-50%] top-[15px] -z-0 h-0.5 w-full ${index < done ? "bg-[#111]" : "bg-[#E8E8E8]"}`}
              />
            ) : null}
            <span
              className={`relative z-10 mx-auto mb-1 grid h-8 w-8 place-items-center rounded-full ${on ? "bg-[#111] text-white" : "bg-[#F6F6F6] text-[#666]"}`}
            >
              <Icon name={step.icon} className="h-4 w-4" />
            </span>
            {step.label}
          </div>
        );
      })}
    </div>
  );
}

function OrderItem({ item, currency }) {
  const total = lineTotal(item);
  const meta = itemMeta(item);
  const image = String(item?.image || "");
  return (
    <div className="grid grid-cols-[64px_1fr_auto] items-center gap-4 border-t border-[#E8E8E8] py-2 text-[14px]">
      <div className="grid aspect-[4/5] w-full place-items-center overflow-hidden rounded-xl bg-[#F6F6F6] text-[#666]">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <Icon name="img" />
        )}
      </div>
      <span className="min-w-0">
        <span className="block font-semibold text-[#111]">{item.title}</span>
        {meta ? <span className="mt-0.5 block text-[12px] leading-6 text-[#666]">{meta}</span> : null}
      </span>
      <b className="whitespace-nowrap tabular-nums">
        {total === null ? "—" : formatMoney(total, currency)}
      </b>
    </div>
  );
}

function OrderCard({ order, canHide }) {
  const items = Array.isArray(order.items) ? order.items : [];
  const lines = invoiceLines(order);
  const track = trackingHref(order);
  const reorder = reorderLines(order);
  const payment = paymentLabel(order);
  const total = order.amountHidden ? "—" : formatMoney(order.total, order.currency);
  const title = order.masked
    ? "طلب سابق على حسابك"
    : order.orderNumber
      ? `طلب رقم ${order.orderNumber}`
      : "طلب";

  return (
    <div className="mt-2 rounded-2xl border border-[#E8E8E8] p-4">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[15px]">{title}</b>
        <StatusBadge order={order} />
      </div>

      {order.createdAtMs ? (
        <div className="mt-2 flex items-center gap-2 text-[13px] text-[#666]">
          <Icon name="cal" className="h-[18px] w-[18px]" />
          <span>{formatDate(order.createdAtMs)}</span>
        </div>
      ) : null}
      {payment ? (
        <div className="mt-1 flex items-center gap-2 text-[13px] text-[#666]">
          <Icon name="cash" className="h-[18px] w-[18px]" />
          <span>{payment}</span>
        </div>
      ) : null}

      {order.masked ? null : <Steps order={order} />}

      {items.map((item, index) => (
        <OrderItem key={`${item.title}-${index}`} item={item} currency={order.currency} />
      ))}

      <div className="mt-2 border-t border-dashed border-[#E8E8E8] pt-2 text-[14px] leading-8">
        {lines.map((line) => (
          <div key={line.key} className="flex items-center justify-between gap-2">
            <span className="text-[#666]">{line.label}</span>
            <span className="tabular-nums">
              {line.amount < 0 ? "−" : ""}
              {formatMoney(Math.abs(line.amount), order.currency)}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2">
          <b>{totalLabel(order)}</b>
          <b className="tabular-nums">{total}</b>
        </div>
      </div>

      {track ? (
        <Link
          href={track}
          className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#111] bg-[#111] px-4 text-[15px] font-semibold text-white"
        >
          <Icon name="truck" />
          تتبع الشحنة
        </Link>
      ) : null}
      {reorder.length ? (
        <ReorderButton
          lines={reorder}
          className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-4 text-[15px] font-semibold text-[#111]"
        />
      ) : null}
      {canHide && !order.masked ? (
        <div className="mt-2 text-left">
          <HideOrderButton orderId={order.id} />
        </div>
      ) : null}
    </div>
  );
}

export default function OrdersTab({
  firstName = "",
  orders = [],
  linkedOrders = [],
  hiddenOrders = [],
  canHide = false,
  showReadError = false,
  accountDateState = "ok",
  notice = "",
  identityNote = "",
  nextCursor = "",
  memberSince = "",
  recommendations = [],
}) {
  const rows = visibleOrders(orders, linkedOrders);

  return (
    <div>
      <h1 className="mt-2 text-[26px] font-bold leading-9">
        {firstName ? `أهلًا، ${firstName}` : "أهلًا بك"}
      </h1>
      {memberSince ? <p className="mt-1 text-[13px] text-[#666]">عضو منذ {memberSince}</p> : null}

      {accountDateState !== "ok" && rows.length > 0 ? (
        <p role="alert" className="mt-4 rounded-xl bg-[#FBEDED] px-4 py-3 text-[13px] font-bold text-[#B23B3B]">
          تعذّر التحقّق من تاريخ إنشاء حسابك؛ لذلك لن نعرض تفاصيل الطلبات إلى حين التحقّق منه.
        </p>
      ) : null}
      {notice ? (
        <p className="mt-4 rounded-2xl border border-[#E8E8E8] bg-[#F6F6F6] p-4 text-[13px] leading-7 text-[#444]">
          {notice}
        </p>
      ) : null}
      {identityNote ? (
        <p className="mt-4 rounded-2xl border border-[#E8E8E8] bg-[#F6F6F6] p-4 text-[13px] leading-7 text-[#444]">
          {identityNote}
        </p>
      ) : null}

      {showReadError ? (
        <p className="mt-4 rounded-2xl border border-[#E8E8E8] p-6 text-center text-[14px] text-[#666]">
          تعذر تحميل الطلبات الآن. حدّث الصفحة بعد قليل.
        </p>
      ) : rows.length === 0 ? (
        notice || identityNote ? null : (
          <p className="mt-4 rounded-2xl border border-dashed border-[#E8E8E8] p-6 text-center text-[14px] text-[#666]">
            لا توجد طلبات مرتبطة بحسابك بعد.
          </p>
        )
      ) : (
        rows.map((order) => <OrderCard key={order.id} order={order} canHide={canHide} />)
      )}

      {nextCursor ? (
        <div className="mt-4 text-center">
          <Link
            href={`/account?cursor=${nextCursor}`}
            className="inline-block min-h-[44px] rounded-xl border border-[#E8E8E8] px-5 py-2 text-[13px] font-semibold text-[#111]"
          >
            عرض المزيد من الطلبات
          </Link>
        </div>
      ) : null}

      {canHide && hiddenOrders.length > 0 ? (
        <details className="mt-4 rounded-xl border border-[#E8E8E8]">
          <summary className="cursor-pointer px-3 py-2 text-[13px] font-bold text-[#111]">
            الطلبات المخفية ({hiddenOrders.length})
          </summary>
          <ul className="divide-y divide-[#F0F0F0]">
            {hiddenOrders.map((row) => (
              <li key={row.ref} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px] text-[#666]">
                <span>
                  {row.createdAtLabel || "—"} · {row.amountHidden ? "—" : formatMoney(row.total, row.currency)}
                </span>
                <HideOrderButton hiddenRef={row.ref} hidden={false} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <h2 className="mt-6 text-[17px] font-bold">قد يعجبك أيضًا</h2>
      {recommendations.length ? (
        <div className="mt-2 grid grid-cols-2 gap-4">
          {recommendations.map((product) => (
            <Link
              key={product.id}
              href={product.href}
              className="flex flex-col overflow-hidden rounded-2xl border border-[#E8E8E8]"
            >
              <div className="grid aspect-[4/5] w-full place-items-center overflow-hidden bg-[#F6F6F6] text-[#666]">
                {product.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={product.image} alt="" className="h-full w-full object-cover" loading="lazy" />
                ) : (
                  <Icon name="img" />
                )}
              </div>
              <div className="px-4 pb-4 pt-2 text-center text-[13px] leading-7">
                {product.title}
                <br />
                <b>{product.priceLabel}</b>
              </div>
            </Link>
          ))}
        </div>
      ) : null}

      <Link
        href="/collections/shop-all"
        className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#111] bg-[#111] px-4 text-[15px] font-semibold text-white"
      >
        <Icon name="bag" />
        تسوق الآن
      </Link>
    </div>
  );
}
