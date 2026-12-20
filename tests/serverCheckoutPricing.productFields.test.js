import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PRODUCT_PRICING_FIELDS, PRODUCT_PRICING_METAFIELD_KEYS } from "@/lib/serverCheckoutPricing";

// التسعير بياخد أسعاره من مستند المنتج، فلازم أي حقل بيقراه يكون مسجّل في
// PRODUCT_PRICING_FIELDS (مكان واحد). الاختبار ده بيفشل لو الكود قرأ حقل مش
// مسجّل — يعني أي خصم/عرض/باقة جديدة محتاجة حقل جديد لازم تضيفه للقايمة الأول.

const SOURCES = ["src/lib/serverCheckoutPricing.js", "src/lib/customerChoiceGiftPricing.js"];
// حقول الكود بيضيفها بنفسه على المنتج بعد قراءته (مش موجودة في المستند).
const CODE_ADDED_FIELDS = new Set(["id", "_resolvedIdentifiers"]);

function readSource(relativePath) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

function collectMatches(source, pattern) {
  const found = new Set();
  for (const match of source.matchAll(pattern)) found.add(match[1]);
  return found;
}

describe("حقول المنتج اللي التسعير بيقراها", () => {
  it("كل حقل منتج بيقراه التسعير مسجّل في القايمة", () => {
    const used = new Set();
    for (const file of SOURCES) {
      for (const field of collectMatches(readSource(file), /\bproduct\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) used.add(field);
    }
    const unlisted = [...used].filter((field) => !CODE_ADDED_FIELDS.has(field) && !PRODUCT_PRICING_FIELDS.includes(field));
    expect(unlisted, `حقول مقروءة ومش مسجّلة في PRODUCT_PRICING_FIELDS: ${unlisted.join(", ")}`).toEqual([]);
  });

  it("كل مفتاح metafields بيقراه التسعير مسجّل في قايمة المفاتيح", () => {
    const used = new Set();
    for (const file of SOURCES) {
      for (const key of collectMatches(readSource(file), /metafields\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) used.add(key);
    }
    const unlisted = [...used].filter((key) => !PRODUCT_PRICING_METAFIELD_KEYS.includes(key));
    expect(unlisted, `مفاتيح metafields مش مسجّلة: ${unlisted.join(", ")}`).toEqual([]);
  });

  it("القايمة نفسها مفيهاش تكرار ومجمّدة", () => {
    expect(new Set(PRODUCT_PRICING_FIELDS).size).toBe(PRODUCT_PRICING_FIELDS.length);
    expect(Object.isFrozen(PRODUCT_PRICING_FIELDS)).toBe(true);
    expect(PRODUCT_PRICING_FIELDS).toContain("price");
    expect(PRODUCT_PRICING_FIELDS).toContain("compareAtPrice");
    expect(PRODUCT_PRICING_FIELDS).toContain("variants");
    expect(PRODUCT_PRICING_FIELDS).toContain("redirectedTo");
  });
});
