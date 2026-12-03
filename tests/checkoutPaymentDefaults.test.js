import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../src/app/checkout/page.js", import.meta.url), "utf8");

describe("checkout payment defaults", () => {
  it("defaults to cash on delivery", () => {
    expect(source).toContain("useState('cod')");
  });

  it("renders COD first, then card, then InstaPay", () => {
    const cod = source.indexOf("setPaymentMethod('cod')");
    const card = source.indexOf("setPaymentMethod('card')");
    const instapay = source.indexOf("setPaymentMethod('instapay')");
    expect(cod).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(cod);
    expect(instapay).toBeGreaterThan(card);
  });
});
