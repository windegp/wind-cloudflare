// طلب تجريبي مايتحوّلش لشحنة حقيقية عند بوسطة: بوسطة بتخصم فلوس وتحرّك بضاعة.
import { describe, expect, it, vi } from "vitest";
import { sendOrderToBosta } from "@/lib/bostaSend";

describe("حارس طلب التجربة عند بوسطة", () => {
  it("sendOrderToBosta بيرفض قبل أي نداء شبكة", async () => {
    const fetchImpl = vi.fn();
    const result = await sendOrderToBosta({
      order: { isTest: true, "Billing Name": "تجربة", Phone: "01055351494", "Shipping City": "القاهرة" },
      area: {}, apiKey: "k", fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("order_is_test");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("طلب حقيقي مايتأثرش بالحارس: بيكمّل لبناء الشحنة بدل ما يترفض", async () => {
    // منطقة غير مربوطة ببوسطة: الدالة بتكمل بعد الحارس وتفشل في بناء الشحنة،
    // وده إثبات إن الحارس ما اعترضش طريق طلب حقيقي.
    await expect(sendOrderToBosta({
      order: { "Billing Name": "عميل", Phone: "01055351494", "Shipping City": "القاهرة", "Shipping Address1": "شارع" },
      area: {}, apiKey: "k", fetchImpl: vi.fn(),
    })).rejects.toMatchObject({ code: "bosta_zone_unmapped" });
  });
});
