import { describe, expect, it } from "vitest";
import {
  SHIPPING_POLICY_HTML,
  policyHtmlFor,
  validatePolicyPayload,
} from "../src/lib/policies.js";

describe("shipping policy default content", () => {
  it("contains the approved facts", () => {
    for (const text of [
      "70 جنيهًا",
      "من يومي عمل إلى خمسة أيام عمل",
      "الدفع عند الاستلام",
      "المحافظ الإلكترونية",
      "خطط تقسيط",
      "معاينة المنتج عند التسليم",
      "أربعة عشر يومًا",
      "ثلاثين يومًا",
      "الإرجاع مجاني",
    ]) {
      expect(SHIPPING_POLICY_HTML).toContain(text);
    }
  });

  it("has clickable track-order and WhatsApp links", () => {
    expect(SHIPPING_POLICY_HTML).toContain('href="/track-order"');
    expect(SHIPPING_POLICY_HTML).toContain("صفحة تتبع الطلب</a>");
    expect(SHIPPING_POLICY_HTML).toContain('href="https://wa.me/201055737110"');
    expect(SHIPPING_POLICY_HTML).toContain("واتساب</a>");
  });

  it("stored admin content overrides the default", () => {
    expect(policyHtmlFor("shipping-policy", "<p>مخصص</p>")).toBe("<p>مخصص</p>");
    expect(policyHtmlFor("shipping-policy", "")).toBe(SHIPPING_POLICY_HTML);
    expect(policyHtmlFor("privacy-policy", "")).toBe("");
  });

  it("validates payloads", () => {
    expect(validatePolicyPayload({ slug: "shipping-policy", htmlContent: "<p>x</p>" }))
      .toEqual({ slug: "shipping-policy", htmlContent: "<p>x</p>" });
    expect(validatePolicyPayload({ slug: "nope", htmlContent: "" }).error).toBe("invalid_slug");
  });
});
