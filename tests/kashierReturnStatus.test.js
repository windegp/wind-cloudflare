// @vitest-environment node
// قاعدة واحدة لحالة الدفع في رجوع كاشير، يستخدمها middleware وisKashierFailureRedirect.
// الحقيقة من الإنتاج: محاولة بطاقة فاشلة رجعت بـ paymentStatus=serverError،
// فلم يكن FAILURE وحده كافيًا. والقاعدة: أي قيمة ليست SUCCESS ولا PENDING فشل،
// وغياب المعامل ليس فشلًا.
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { isKashierFailureStatus } from "@/lib/kashierReturnStatus";
import { isKashierFailureRedirect } from "@/lib/checkoutThankYouState";

const ORDER = "WIND-D-1b562800-5e4e-4f25-aa78-c67a5b418c2d";
const visit = query => middleware(new NextRequest(`https://windeg.com/thank-you?${query}`));
const at = (path, query) => middleware(new NextRequest(`https://windeg.com${path}?${query}`));

describe("قيمة paymentStatus", () => {
  it("serverError فشل، كما في الرجوع الحقيقي", () => {
    expect(isKashierFailureStatus("serverError")).toBe(true);
    const response = visit(`paymentStatus=serverError&merchantOrderId=${ORDER}&currency=EGP&amount=865.00`);
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location"), "https://windeg.com");
    expect(location.pathname).toBe("/checkout");
    expect(location.searchParams.get("payment")).toBe("failed");
    expect(location.searchParams.get("merchantOrderId")).toBe(ORDER);
  });

  it("FAILED وdeclined وكل قيمة أخرى غير SUCCESS/PENDING فشل", () => {
    for (const value of ["FAILED", "failed", "declined", "Declined", "cancelled", "anything", "0"]) {
      expect(isKashierFailureStatus(value)).toBe(true);
      expect(visit(`paymentStatus=${value}&orderId=${ORDER}`).status).toBe(307);
    }
  });

  it("PENDING لا يُحوَّل", () => {
    for (const value of ["PENDING", "pending", "Pending"]) {
      expect(isKashierFailureStatus(value)).toBe(false);
      expect(visit(`paymentStatus=${value}&orderId=${ORDER}`).headers.get("location")).toBe(null);
    }
  });

  it("SUCCESS لا يُحوَّل", () => {
    for (const value of ["SUCCESS", "success", "Success"]) {
      expect(isKashierFailureStatus(value)).toBe(false);
      expect(visit(`paymentStatus=${value}&orderId=${ORDER}`).headers.get("location")).toBe(null);
    }
  });

  it("غياب القيمة أو المعامل لا يُحوَّل", () => {
    expect(isKashierFailureStatus(null)).toBe(false);
    expect(isKashierFailureStatus("")).toBe(false);
    expect(isKashierFailureStatus("   ")).toBe(false);
    expect(visit(`orderId=${ORDER}`).headers.get("location")).toBe(null);
    expect(visit("").headers.get("location")).toBe(null);
  });

  it("اسم معامل آخر لا يُقرأ: القاعدة على paymentStatus وحده", () => {
    expect(visit(`status=FAILURE&orderId=${ORDER}`).headers.get("location")).toBe(null);
  });

  it("مسار بشرطة أخيرة يُحوَّل كذلك", () => {
    expect(at("/thank-you/", "paymentStatus=serverError").status).toBe(307);
  });
});

describe("نسخة واحدة للقاعدة", () => {
  it("isKashierFailureRedirect يتبع نفس الدالة تمامًا", () => {
    for (const value of ["serverError", "FAILED", "declined", "PENDING", "SUCCESS", "", null]) {
      expect(isKashierFailureRedirect(value)).toBe(isKashierFailureStatus(value));
    }
    expect(isKashierFailureRedirect("serverError")).toBe(true);
    expect(isKashierFailureRedirect("PENDING")).toBe(false);
    expect(isKashierFailureRedirect(null)).toBe(false);
  });
});
