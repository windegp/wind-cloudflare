import { describe, expect, it, vi } from "vitest";
import { writeFileSync } from "fs";
import { buildBreakdownRows, buildCheckoutEmails, orderDateFromStored } from "@/lib/checkoutEmailTemplate";

const formData = { firstName: "Ali", lastName: "Hassan", phone: "01000000000", address: "12 Nasr St", city: "Cairo", governorate: "Cairo", email: "a@b.com" };
const quote = {
  subtotal: 1000, discount: 300, shipping: 0, total: 700, productDiscountTotal: 100, originalSubtotal: 1100,
  discountLines: [{ source: "offer", label: "عرض: الجمعة البيضاء", amount: 200 }, { source: "first_order", label: "خصم الطلب الأول", amount: 100 }],
  lineItems: [{ productTitle: "Shirt", price: 500, quantity: 2, selectedSize: "L" }],
  cartItems: [],
};

describe("order emails", () => {
  it("itemizes each discount so the lines add up to the total", () => {
    const rows = buildBreakdownRows(quote);
    expect(rows.discountRows.map(r => r.amount)).toEqual([200, 100]);
    expect(rows.subtotal - rows.discountRows.reduce((s, r) => s + r.amount, 0) + rows.shipping).toBe(rows.total);
    expect(rows.saved).toBe(400);
  });
  it("savings exclude shipping and do not double count a free gift", () => {
    const q = { subtotal: 798, originalSubtotal: 798, productDiscountTotal: 399, discount: 399, shipping: 70, total: 469, discountLines: [{ label: "عرض", amount: 399 }] };
    expect(buildBreakdownRows(q).saved).toBe(399);
  });
  it("falls back to one discount line when lines are missing or do not add up", () => {
    expect(buildBreakdownRows({ ...quote, discountLines: [] }).discountRows).toEqual([{ label: "الخصم", amount: 300 }]);
    expect(buildBreakdownRows({ ...quote, discountLines: [{ label: "x", amount: 5 }] }).discountRows).toEqual([{ label: "الخصم", amount: 300 }]);
    expect(buildBreakdownRows({ ...quote, discount: 0, discountLines: [] }).discountRows).toEqual([]);
  });
  it("shows the discount lines in both the admin and the customer email", () => {
    const { adminHtml, customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1001", orderId: "WIND-D-abc", signedQuote: quote });
    for (const html of [adminHtml, customerHtml]) {
      expect(html).toContain("عرض: الجمعة البيضاء");
      expect(html).toContain("خصم الطلب الأول");
      expect(html).toContain(html === adminHtml ? "- 200" : "−200 ج.م");
      expect(html).toContain("700");
    }
    expect(adminHtml).toContain("/admin/orders/WIND-D-abc");
    expect(adminHtml).toContain("عرض الطلب");
  });
  it("escapes discount labels", () => {
    const { adminHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1", signedQuote: { ...quote, discountLines: [{ label: "<script>x</script>", amount: 300 }] } });
    expect(adminHtml).not.toContain("<script>");
  });
  it("works for a quote with no discount", () => {
    const { adminHtml, customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1", signedQuote: { subtotal: 500, shipping: 50, total: 550, lineItems: quote.lineItems } });
    expect(adminHtml).toContain("550");
    expect(customerHtml).toContain("550");
  });
  it("puts the logo at the bottom and links the customer button to order tracking", () => {
    const { adminHtml, customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1001", orderId: "WIND-D-abc", signedQuote: quote });
    expect(adminHtml.indexOf("/logo.png")).toBeGreaterThan(adminHtml.indexOf("عنوان الشحن"));
    expect(customerHtml).toContain("/track-order?order=1001");
    expect(customerHtml).toContain("عرض الطلب");
    expect(customerHtml).toContain("شكراً");
    expect(customerHtml).toContain("ملخص الطلب");
    expect(customerHtml).not.toContain("خصم الطلب القادم");
  });
});

it.skipIf(!process.env.DUMP_EMAIL)("dump", () => {
  const q = { ...quote, lineItems: [{ productTitle: "تيشيرت قطن أسود", price: 350, quantity: 3, selectedSize: "L", selectedColor: "أسود" }, { productTitle: "كاب هدية", price: 0, quantity: 1, isOfferBenefit: true, isFree: true }] , subtotal: 1050, discount: 300, total: 750};
  const r = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "1001", orderId: "x", signedQuote: q });
  writeFileSync("/tmp/ea.html", r.adminHtml); writeFileSync("/tmp/ec.html", r.customerHtml);
});

describe("new customer email sections", () => {
  it("shows next-order code and recommendations only when provided, aggregates duplicates", () => {
    const q = { ...quote, lineItems: [
      { productTitle: "A", price: 100, quantity: 1, selectedSize: "L", selectedColor: "أسود", image: "https://x/a.jpg" },
      { productTitle: "A", price: 100, quantity: 2, selectedSize: "L", selectedColor: "أسود", image: "https://x/a.jpg" },
    ], subtotal: 300, discount: 0, discountLines: [], shipping: 70, total: 370 };
    const { customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "9", signedQuote: q,
      nextOrderDiscount: { code: "WINDABC", percent: 10 },
      recommendations: [{ id: "r1", title: "Rec", price: 200, images: ["https://x/r.jpg"] }],
      orderDate: new Date("2026-12-18T12:00:00+02:00") });
    expect(customerHtml).toContain("خصم الطلب القادم 🎉");
    expect(customerHtml).toContain("WINDABC");
    expect(customerHtml).toContain("قد يعجبك أيضاً");
    expect(customerHtml).toContain("الكمية: 3");
    expect(customerHtml).toContain("300");
    // طلب الجمعة: ٢-٥ أيام عمل من التأكيد = الأحد ٢٠ إلى الأربعاء ٢٣ ديسمبر.
    expect(customerHtml).toContain("من الأحد، 20 ديسمبر إلى الأربعاء، 23 ديسمبر");
    expect(customerHtml).toContain("الدفع عند الاستلام");
  });

  it("Monday order promises Wednesday 23 to Sunday 27 December (2-5 working days from confirmation)", () => {
    const { customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "9", signedQuote: quote,
      orderDate: new Date("2026-12-21T12:00:00+02:00") });
    expect(customerHtml).toContain("من الأربعاء، 23 ديسمبر إلى الأحد، 27 ديسمبر");
    // الفرق القديم كان بيخليها الخميس 24 إلى الاثنين 28.
    expect(customerHtml).not.toContain("الخميس، 24 ديسمبر");
    expect(customerHtml).not.toContain("الاثنين، 28 ديسمبر");
  });

  it("Friday order promises Sunday 20 to Wednesday 23 December (Friday never counted)", () => {
    const { customerHtml } = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "9", signedQuote: quote,
      orderDate: new Date("2026-12-18T12:00:00+02:00") });
    expect(customerHtml).toContain("من الأحد، 20 ديسمبر إلى الأربعاء، 23 ديسمبر");
    expect(customerHtml).not.toContain("الاثنين، 21 ديسمبر");
    expect(customerHtml).not.toContain("الخميس، 24 ديسمبر");
  });
});

describe("order date comes from the order, never from send time", () => {
  it("reads the stored Cairo wall-clock stamp and ISO stamps", async () => {
    const wall = orderDateFromStored("2026-12-21 23:50:00");
    expect(wall).toBeInstanceOf(Date);
    // نفس اللحظة اللي بتطلع من ISO صريح بنفس ساعة حائط القاهرة.
    expect(wall.toISOString()).toBe("2026-12-21T21:50:00.000Z");
    expect(orderDateFromStored("2026-07-01 23:50:00").toISOString()).toBe("2026-07-01T20:50:00.000Z"); // توقيت صيفي +3
    expect(orderDateFromStored("2026-12-21T21:50:00.000Z").toISOString()).toBe("2026-12-21T21:50:00.000Z");
    expect(orderDateFromStored("")).toBeNull();
    expect(orderDateFromStored(undefined)).toBeNull();
    expect(orderDateFromStored("not a date")).toBeNull();
  });

  it("keeps the same window when the email is rebuilt after midnight", () => {
    const orderDate = new Date("2026-12-21T21:50:00.000Z"); // الاثنين 23:50 القاهرة
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T21:55:00.000Z"));
      const first = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "9", signedQuote: quote, orderDate }).customerHtml;
      vi.setSystemTime(new Date("2026-12-22T06:20:00.000Z")); // بعد نص الليل بكتير
      const resend = buildCheckoutEmails({ paymentMethod: "cod", formData, orderNumber: "9", signedQuote: quote, orderDate }).customerHtml;
      expect(first).toContain("من الأربعاء، 23 ديسمبر إلى الأحد، 27 ديسمبر");
      expect(resend).toContain("من الأربعاء، 23 ديسمبر إلى الأحد، 27 ديسمبر");
      expect(resend).not.toContain("الخميس، 24 ديسمبر");
    } finally {
      vi.useRealTimers();
    }
  });
});
