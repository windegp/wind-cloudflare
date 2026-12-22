// صفّ طلب قابل للفتح: ملخّص مضغوط في السطر، والفاتورة داخل الفتح.
//
// الفتح بـ<details>/<summary> لا بزر جافاسكربت: يعمل بلوحة المفاتيح أصلًا
// (Enter/Space)، وحالة الفتح معلنة لقارئ الشاشة، وبلا أي حزمة عميل إضافية.
//
// ولا قراءة عند الفتح: كل ما يُعرض جاء مع المستند الذي قرأه الاستعلام
// (lineItems, Subtotal, Shipping, "Discount Amount", Total).
// أي سطر لا يوجد له حقل يُحذف، ولا يُعرض صفر ولا بديل.

import HideOrderButton from "@/app/account/HideOrderButton";
import { formatDate, formatMoney, STATUS_LABELS } from "@/app/account/accountFormat";

export default function OrderDetails({ order, hidden = false }) {
  const items = Array.isArray(order.items) ? order.items : [];
  const title = order.masked
    ? "طلب سابق على حسابك"
    : order.orderNumber ? `طلب رقم ${order.orderNumber}` : "طلب";
  const status = order.masked ? "بانتظار تأكيد رقم الطلب" : (STATUS_LABELS[order.status] || "غير محدد");

  // حارس التطابق: لا نعرض سطور المجموع الفرعي/الخصم/الشحن إلا إذا جمعت
  // الإجمالي المعروض (بهامش سنت واحد). مستند ناقص حقلًا قد يُنتج سطورًا لا
  // تُفسّر الإجمالي، فحينها يُعرض الإجمالي وحده — وهو المرجع دائمًا.
  const subtotal = Number(order.subtotal) || 0;
  const shipping = Number(order.shipping) || 0;
  const discount = Number(order.discount) || 0;
  const total = Number(order.total) || 0;
  const hasBreakdown = subtotal > 0 || shipping > 0 || discount > 0;
  const linesReconcile = hasBreakdown && Math.abs(subtotal + shipping - discount - total) <= 0.01;

  return (
    <li className="text-[14px]">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-x-3 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1A1A1A] [&::-webkit-details-marker]:hidden">
          <svg className="shrink-0 text-[#8A8078] transition-transform group-open:rotate-180" width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="min-w-0 flex-1">
            <span className="block whitespace-nowrap font-semibold text-[#1A1A1A]">
              <span className="sr-only">{order.masked ? "تفاصيل الطلب" : `تفاصيل الطلب رقم ${order.orderNumber}`}</span>
              {title}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[#6B625B]">
              <span className="whitespace-nowrap">{formatDate(order.createdAtMs)}</span>
              <span className="whitespace-nowrap">{status}</span>
            </span>
          </span>
          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-[#1A1A1A]">{formatMoney(order.total, order.currency)}</span>
        </summary>

        <div className="border-t border-[#F0ECE7] px-4 pb-4 pt-3">
          {items.length ? (
            <div>
              <h3 className="text-[13px] font-semibold text-[#1A1A1A]">المنتجات</h3>
              <ul className="mt-2 space-y-2">
                {items.map((item, index) => (
                  <li key={`${item.title}-${index}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 text-[#3A332E]">{item.title}</span>
                    <span className="whitespace-nowrap text-[12px] text-[#6B625B]">الكمية: {item.quantity}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <dl className="mt-3 space-y-1 border-t border-[#F0ECE7] pt-3 text-[13px]">
            {linesReconcile && subtotal > 0 ? (
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-[#6B625B]">المجموع الفرعي</dt>
                <dd className="whitespace-nowrap tabular-nums text-[#3A332E]">{formatMoney(subtotal, order.currency)}</dd>
              </div>
            ) : null}
            {linesReconcile && discount > 0 ? (
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="min-w-0 text-[#6B625B]">{order.discountLabel ? `الخصم — ${order.discountLabel}` : "الخصم"}</dt>
                <dd className="whitespace-nowrap tabular-nums text-[#3A332E]">{formatMoney(discount, order.currency)}</dd>
              </div>
            ) : null}
            {linesReconcile && shipping > 0 ? (
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-[#6B625B]">الشحن</dt>
                <dd className="whitespace-nowrap tabular-nums text-[#3A332E]">{formatMoney(shipping, order.currency)}</dd>
              </div>
            ) : null}
            <div className="flex flex-wrap justify-between gap-x-3 pt-1">
              <dt className="font-semibold text-[#1A1A1A]">الإجمالي</dt>
              <dd className="whitespace-nowrap font-semibold tabular-nums text-[#1A1A1A]">{formatMoney(total, order.currency)}</dd>
            </div>
          </dl>

          <div className="mt-3">
            <HideOrderButton orderId={order.id} hidden={hidden} />
          </div>
        </div>
      </details>
    </li>
  );
}
