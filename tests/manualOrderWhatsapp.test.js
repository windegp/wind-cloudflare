// الطلب اليدوي لازم يبعت تأكيد الواتساب زي طلب الموقع، والطلب التجريبي
// ما يبعتش (المعالج نفسه بيتخطاه). المهمة بتتنفّذ بعد customer_counters
// عشان رقم الطلب يكون موجود قبل الإرسال.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const routeSource = readFileSync(new URL("../src/app/api/admin/orders/manual/route.js", import.meta.url), "utf8");

describe("الطلب اليدوي والواتساب", () => {
  it("customer_whatsapp في قايمة التنفيذ الفوري بعد customer_counters", () => {
    const line = routeSource.split("\n").find((l) => l.includes("const DELIVERY_JOBS ="));
    expect(line).toContain('"customer_whatsapp"');
    const jobs = line.slice(line.indexOf("["), line.indexOf("]") + 1);
    expect(jobs.indexOf('"customer_whatsapp"')).toBeGreaterThan(jobs.indexOf('"customer_counters"'));
    expect(jobs.indexOf('"customer_whatsapp"')).toBeLessThan(jobs.indexOf('"customer_email"'));
  });

  it("المعالج نفسه بيتخطى الطلب التجريبي بصمت", async () => {
    const { sendOrderConfirmationWhatsApp } = await import("@/lib/whatsappSend");
    const result = await sendOrderConfirmationWhatsApp({
      orderId: "WIND-X", orderNumber: "1888", total: 1320, phone: "01055351494", isTest: true,
    });
    expect(result).toEqual({ ok: false, skipped: "test_order" });
  });

  it("المعالج بيستخدم نفس مفاتيح التخطي المعروفة لطلب حقيقي بلا رقم أو بلا توكن", async () => {
    const { sendOrderConfirmationWhatsApp } = await import("@/lib/whatsappSend");
    expect(await sendOrderConfirmationWhatsApp({ orderId: "WIND-X", orderNumber: "", total: 1320, phone: "01055351494" }))
      .toEqual({ ok: false, skipped: "missing_order_number" });
    expect(await sendOrderConfirmationWhatsApp({ orderId: "WIND-X", orderNumber: "1888", total: 1320, phone: "abc" }))
      .toEqual({ ok: false, skipped: "invalid_phone" });
  });
});
