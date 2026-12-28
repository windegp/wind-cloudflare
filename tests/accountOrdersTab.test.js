// تبويب الطلبات: الحالة، شريط المراحل، الفاتورة، إعادة الطلب، والتتبع.
// كل القواعد دي قرارات مالك ثابتة، فبتتختبر على الدوال النقية نفسها.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/context/CartContext", () => ({ useCart: () => ({ addToCart: () => {} }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
}));

const {
  statusView,
  completedSteps,
  paymentLabel,
  invoiceLines,
  totalLabel,
  itemMeta,
  lineTotal,
  reorderLines,
  trackingHref,
  visibleOrders,
  ORDER_STEPS,
} = await import("@/app/account/accountOrdersView");
const { default: OrdersTab } = await import("@/app/account/OrdersTab");
const { default: AccountShell } = await import("@/app/account/AccountShell");

const order = {
  id: "ord-1887",
  orderNumber: 1887,
  createdAtMs: Date.UTC(2026, 11, 28, 10, 0, 0),
  status: "prepared",
  paymentMethod: "cod",
  currency: "EGP",
  total: 742,
  subtotal: 840,
  discount: 168,
  discountLabel: "القطعة الثانية 40%",
  shipping: 70,
  amountHidden: false,
  masked: false,
  items: [
    { productId: "p-white", title: "طقم كلسون حراري أبيض", quantity: 1, price: 420, size: "موحد", color: "أبيض", image: "" },
    { productId: "p-blue", title: "طقم كلسون حراري أزرق", quantity: 1, price: 420, size: "موحد", color: "أزرق", image: "" },
  ],
};

const maskedOrder = {
  id: "masked-abc",
  orderNumber: null,
  createdAtMs: Date.UTC(2026, 10, 1, 10, 0, 0),
  status: "",
  paymentMethod: "",
  currency: "",
  total: null,
  subtotal: 0,
  discount: 0,
  shipping: 0,
  amountHidden: true,
  masked: true,
  items: [],
};

describe("حالة الطلب وشارته", () => {
  it("المسلَّم أخضر، والباقي منتظر", () => {
    expect(statusView({ ...order, status: "delivered" })).toEqual({ label: "تم التسليم", tone: "done" });
    expect(statusView(order)).toEqual({ label: "جاهز للشحن", tone: "wait" });
  });

  it("الحالة غير المعروفة تُعرض «قيد التجهيز» بلا اختلاق", () => {
    expect(statusView({ ...order, status: "" }).label).toBe("قيد التجهيز");
    expect(statusView({ ...order, status: "weird" }).label).toBe("قيد التجهيز");
    expect(statusView({ ...order, status: "paid" }).label).toBe("مدفوع");
  });

  it("الطلب المعتّم بلا حالة: «بانتظار تأكيد رقم الطلب»", () => {
    expect(statusView(maskedOrder).label).toBe("بانتظار تأكيد رقم الطلب");
  });
});

describe("شريط المراحل الأربع", () => {
  it("أربع مراحل بأسمائها الرسمية", () => {
    expect(ORDER_STEPS.map((step) => step.label)).toEqual(["تم الطلب", "التجهيز", "الشحن", "التسليم"]);
  });

  it("عدد المراحل المكتملة يتبع الحالة", () => {
    expect(completedSteps({ ...order, status: "delivered" })).toBe(4);
    expect(completedSteps({ ...order, status: "fulfilled" })).toBe(3);
    expect(completedSteps({ ...order, status: "prepared" })).toBe(2);
    expect(completedSteps({ ...order, status: "paid" })).toBe(1);
    expect(completedSteps({ ...order, status: "cancelled" })).toBe(0);
    expect(completedSteps(maskedOrder)).toBe(0);
  });
});

describe("طريقة الدفع والإجمالي", () => {
  it("الدفع عند الاستلام بنص رسمي، وعنوان الإجمالي يتبعه", () => {
    expect(paymentLabel(order)).toBe("الدفع عند الاستلام");
    expect(totalLabel(order)).toBe("الإجمالي عند الاستلام");
  });

  it("البطاقة وإنستا باي", () => {
    expect(paymentLabel({ ...order, paymentMethod: "card" })).toBe("بطاقة ائتمان");
    expect(paymentLabel({ ...order, paymentMethod: "instapay" })).toBe("إنستا باي");
    expect(totalLabel({ ...order, paymentMethod: "card" })).toBe("الإجمالي");
  });

  it("الطلب المعتّم بلا طريقة دفع", () => {
    expect(paymentLabel(maskedOrder)).toBe("");
  });
});

describe("سطور الفاتورة", () => {
  it("تُعرض فقط لما تجمع الإجمالي", () => {
    const lines = invoiceLines(order);
    expect(lines.map((line) => line.key)).toEqual(["subtotal", "discount", "shipping"]);
    expect(lines[1].amount).toBe(-168);
    expect(lines[1].label).toBe("الخصم — القطعة الثانية 40%");
  });

  it("سطر لا يجمع الإجمالي ⇒ الفاتورة تُخفى ويبقى الإجمالي", () => {
    expect(invoiceLines({ ...order, total: 700 })).toEqual([]);
  });

  it("المبلغ المخفي ⇒ مفيش سطور أصلًا", () => {
    expect(invoiceLines({ ...order, amountHidden: true })).toEqual([]);
  });

  it("طلب بلا أي سطر مجموع ⇒ مفيش سطور", () => {
    expect(invoiceLines({ ...order, subtotal: 0, discount: 0, shipping: 0, total: 0 })).toEqual([]);
  });
});

describe("سطور المنتجات وإعادة الطلب", () => {
  it("وصف السطر: المقاس واللون والكمية", () => {
    expect(itemMeta(order.items[0])).toBe("المقاس موحد · أبيض · الكمية 1");
    expect(itemMeta({ quantity: 2 })).toBe("الكمية 2");
    expect(itemMeta({})).toBe("");
  });

  it("إجمالي السطر = السعر × الكمية", () => {
    expect(lineTotal({ price: 420, quantity: 2 })).toBe(840);
    expect(lineTotal({ price: 420 })).toBe(null);
  });

  it("إعادة الطلب بتحفظ المعرّف والمقاس واللون", () => {
    const lines = reorderLines(order);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ id: "p-white", qty: 1, selectedSize: "موحد", selectedColor: "أبيض" });
  });

  it("السطر اللي بلا معرّف منتج ما بيتخمّنش", () => {
    const lines = reorderLines({ ...order, items: [{ title: "بلا معرّف", quantity: 1, price: 100 }] });
    expect(lines).toEqual([]);
  });

  it("الطلب المعتّم ما ينفعش يتعاد", () => {
    expect(reorderLines(maskedOrder)).toEqual([]);
  });
});

describe("تتبع الشحنة", () => {
  it("رابط صفحة الموقع برقم الطلب", () => {
    expect(trackingHref(order)).toBe("/track-order?order=1887");
  });

  it("بلا رقم طلب (معتّم) ⇒ مفيش رابط", () => {
    expect(trackingHref(maskedOrder)).toBe("");
  });
});

describe("دمج الطلبات", () => {
  it("بلا تكرار وبنفس الترتيب", () => {
    const rows = visibleOrders([order], [{ ...order }, { ...order, id: "other" }]);
    expect(rows.map((row) => row.id)).toEqual(["ord-1887", "other"]);
  });
});

describe("رسم تبويب الطلبات", () => {
  const html = renderToStaticMarkup(
    React.createElement(OrdersTab, {
      firstName: "دعاء",
      orders: [order],
      recommendations: [{ id: "p1", title: "طقم قطني", href: "/products/p1", image: "", priceLabel: "٤٢٠٫٠٠ ج.م" }],
    })
  );

  it("التحية واسم العميل", () => {
    expect(html).toContain("أهلًا، دعاء");
  });

  it("بطاقة الطلب: الرقم والحالة والتاريخ وطريقة الدفع", () => {
    expect(html).toContain("طلب رقم 1887");
    expect(html).toContain("جاهز للشحن");
    expect(html).toContain("الدفع عند الاستلام");
    expect(html).toContain("الإجمالي عند الاستلام");
  });

  it("المراحل والمنتجات والفاتورة", () => {
    for (const label of ["تم الطلب", "التجهيز", "الشحن", "التسليم"]) expect(html).toContain(label);
    expect(html).toContain("طقم كلسون حراري أبيض");
    expect(html).toContain("المجموع الفرعي");
    expect(html).toContain("الشحن");
  });

  it("الأزرار: تتبع الشحنة وإعادة الطلب", () => {
    expect(html).toContain("تتبع الشحنة");
    expect(html).toContain('href="/track-order?order=1887"');
    expect(html).toContain("إعادة الطلب");
  });

  it("أسفل التبويب: تسوق الآن بس، ومفيش «قد يعجبك أيضًا»", () => {
    expect(html).not.toContain("قد يعجبك أيضًا");
    expect(html).not.toContain("طقم قطني");
    expect(html).toContain("تسوق الآن");
    expect(html).toContain('href="/collections/shop-all"');
  });

  it("الأيقونة بعد النص في أزرار الحساب", () => {
    const shop = html.slice(html.indexOf("تسوق الآن"));
    expect(shop.indexOf("تسوق الآن")).toBeLessThan(shop.indexOf("<svg"));
  });

  it("الطلب المعتّم: بلا رقم وبلا منتجات وبلا أزرار، والإجمالي «—»", () => {
    const maskedHtml = renderToStaticMarkup(
      React.createElement(OrdersTab, { firstName: "", orders: [maskedOrder], recommendations: [] })
    );
    expect(maskedHtml).toContain("طلب سابق على حسابك");
    expect(maskedHtml).not.toContain("طلب رقم");
    expect(maskedHtml).not.toContain("تتبع الشحنة");
    expect(maskedHtml).not.toContain("إعادة الطلب");
    expect(maskedHtml).toContain("—");
  });

  it("مفيش طلبات: رسالة واحدة واضحة", () => {
    const emptyHtml = renderToStaticMarkup(React.createElement(OrdersTab, { orders: [], recommendations: [] }));
    expect(emptyHtml).toContain("لا توجد طلبات مرتبطة بحسابك بعد.");
  });

  it("تعذّر القراءة: رسالة تعذّر التحميل", () => {
    const errorHtml = renderToStaticMarkup(React.createElement(OrdersTab, { orders: [], showReadError: true }));
    expect(errorHtml).toContain("تعذر تحميل الطلبات الآن");
  });
});

describe("هيكل الحساب", () => {
  const html = renderToStaticMarkup(
    React.createElement(AccountShell, { avatarLetter: "د", ordersTab: React.createElement("p", null, "الطلبات هنا"), profileTab: React.createElement("p", null, "الملف هنا") })
  );

  it("بلا شعار، وحرف الاسم في الدايرة", () => {
    expect(html).not.toContain("/logo.png");
    expect(html).toContain(">د<");
  });

  it("تبويبان فقط: الطلبات والملف الشخصي", () => {
    expect(html).toContain("الطلبات");
    expect(html).toContain("الملف الشخصي");
    expect(html).not.toContain("الإعدادات");
    expect(html).not.toContain("بياناتي");
  });

  it("التبويب الأول نشط افتراضيًا", () => {
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("الطلبات هنا");
  });
});
