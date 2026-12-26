// تسمية حالة «آخر طلب» في كارت /account لحساب جوجل: «جاهز للشحن» و«مرتجع»
// كانتا تسقطان إلى «قيد التجهيز».
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import GoogleAccount from "@/app/account/GoogleAccount";

const render = (fulfillment) => renderToStaticMarkup(
  React.createElement(GoogleAccount, {
    initial: { firstName: "منى", phone: "01000000000", governorate: "القاهرة", city: "مدينة نصر", address: "شارع ١", birthdate: "1990-01-01" },
    email: "m@example.com",
    orders: [{ id: "A1", data: { "Order Number": 1862, "Fulfillment Status": fulfillment, Total: 1340, lineItems: [{ title: "قميص" }] } }],
    logout: null,
  }),
);

describe("تسمية حالة آخر طلب في الكارت", () => {
  it("جاهز للشحن تظهر باسمها", () => {
    expect(render("prepared")).toContain("جاهز للشحن");
  });
  it("مرتجع تظهر باسمها", () => {
    expect(render("returned")).toContain("مرتجع");
  });
  it("تم الشحن تبقى زي ما هي", () => {
    expect(render("shipped")).toContain("تم الشحن");
  });
  it("بلا حالة تجهيز: قيد التجهيز", () => {
    expect(render("")).toContain("قيد التجهيز");
  });
});
