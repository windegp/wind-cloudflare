import { describe, expect, it } from "vitest";
import {
  SHIPPING_POLICY_HTML,
  policyHtmlFor,
  validatePolicyPayload,
} from "../src/lib/policies.js";

describe("shipping policy default content", () => {
  it("contains the approved facts", () => {
    for (const text of [
      "تظهر مصاريف الشحن في صفحة الدفع",
      "للاستفسار عن الطلب",
      "من 2 إلى 5 أيام عمل",
      "الدفع عند الاستلام",
      "المحافظ الإلكترونية",
      "خطط تقسيط",
      "معاينة المنتج عند التسليم",
      "14 يومًا",
      "30 يومًا",
      "الإرجاع مجاني",
    ]) {
      expect(SHIPPING_POLICY_HTML).toContain(text);
    }
  });

  it("has clickable track-order and WhatsApp links", () => {
    expect(SHIPPING_POLICY_HTML).toContain('href="/track-order"');
    expect(SHIPPING_POLICY_HTML).toContain("صفحة تتبع الطلب</strong></a>");
    expect(SHIPPING_POLICY_HTML).toContain('href="https://wa.me/201055737110"');
    expect(SHIPPING_POLICY_HTML).toContain("واتساب</strong></a>");
  });

  it("keeps the old page design (wp shell) with the new text inside", () => {
    for (const marker of ['class="wp"','wp-shell','wp-crumbs','wp-toc','wp-sec','wp-help','wp-foot','wp-more']) {
      expect(SHIPPING_POLICY_HTML).toContain(marker);
    }
  });

  it("has no shipping amount in pounds", () => {
    expect(SHIPPING_POLICY_HTML).not.toMatch(/[0-9٠-٩]+\s*جنيه/);
  });

  it("approved default overrides stale stored content, fresh admin save wins", () => {
    expect(policyHtmlFor("shipping-policy", "<p>قديم</p>")).toBe(SHIPPING_POLICY_HTML);
    expect(policyHtmlFor("shipping-policy", "<p>قديم</p>", "2026-12-01T00:00:00.000Z")).toBe(SHIPPING_POLICY_HTML);
    expect(policyHtmlFor("shipping-policy", "<p>جديد</p>", "2026-12-16T00:00:00.000Z")).toBe("<p>جديد</p>");
    expect(policyHtmlFor("shipping-policy", "")).toBe(SHIPPING_POLICY_HTML);
    expect(policyHtmlFor("privacy-policy", "<p>خصوصية</p>")).toBe("<p>خصوصية</p>");
    expect(policyHtmlFor("privacy-policy", "")).toBe("");
  });

  it("validates payloads", () => {
    expect(validatePolicyPayload({ slug: "shipping-policy", htmlContent: "<p>x</p>" }))
      .toEqual({ slug: "shipping-policy", htmlContent: "<p>x</p>" });
    expect(validatePolicyPayload({ slug: "nope", htmlContent: "" }).error).toBe("invalid_slug");
  });
});
