import { describe, expect, it } from "vitest";
import { buildPromoQuoteFingerprint } from "@/lib/promoQuotePreview";

const base = {
  code: "save10",
  cartItems: [{ id: "A", qty: 1, selectedSize: "M", selectedColor: "أسود" }],
  customerEmail: "Buyer@Example.com ",
  customerPhone: "0100 000 0000",
  governorate: "القاهرة",
  customerChoiceGiftSelections: [],
  offerGiftSelections: {},
};

describe("بصمة حساب الكود", () => {
  it("نفس المدخلات بتدي نفس البصمة (مع تطبيع الكود والإيميل والموبايل)", () => {
    const a = buildPromoQuoteFingerprint(base);
    const b = buildPromoQuoteFingerprint({
      ...base,
      code: " SAVE10 ",
      customerEmail: "buyer@example.com",
      customerPhone: "01000000000",
    });
    expect(a).toBe(b);
  });

  it("أي تغيير في السلة أو الكمية أو المقاس أو المحافظة بيغيّر البصمة", () => {
    const basePrint = buildPromoQuoteFingerprint(base);
    expect(buildPromoQuoteFingerprint({ ...base, cartItems: [{ id: "A", qty: 2, selectedSize: "M", selectedColor: "أسود" }] })).not.toBe(basePrint);
    expect(buildPromoQuoteFingerprint({ ...base, cartItems: [{ id: "B", qty: 1 }] })).not.toBe(basePrint);
    expect(buildPromoQuoteFingerprint({ ...base, cartItems: [{ id: "A", qty: 1, selectedSize: "L", selectedColor: "أسود" }] })).not.toBe(basePrint);
    expect(buildPromoQuoteFingerprint({ ...base, governorate: "الجيزة" })).not.toBe(basePrint);
    expect(buildPromoQuoteFingerprint({ ...base, code: "OTHER" })).not.toBe(basePrint);
  });

  it("اختيارات الهدايا والموبايل الغلط بيغيّروا البصمة", () => {
    const basePrint = buildPromoQuoteFingerprint(base);
    expect(buildPromoQuoteFingerprint({ ...base, customerChoiceGiftSelections: [{ selectionId: "g1", id: "G" }] })).not.toBe(basePrint);
    expect(buildPromoQuoteFingerprint({ ...base, customerPhone: "01000000001" })).not.toBe(basePrint);
  });
});
