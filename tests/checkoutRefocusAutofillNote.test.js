// After picking an area the field keeps focus, so coming back to it fires no
// focus event. The list must reopen on click and on typing. Autofill colour
// must fill the whole field box, and the shipping note is black.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const picker = read("../src/components/checkout/AreaSuggestions.jsx");
const css = read("../src/app/globals.css");
const page = read("../src/app/checkout/page.js");

describe("area suggestions reopen without a new focus event", () => {
  it("opens on click and on input, besides focus and ArrowDown", () => {
    expect(picker).toContain("onClick: () => setOpen(true),");
    expect(picker).toContain("onInput: () => setOpen(true),");
    expect(picker).toContain("onFocus: (event) => {\n      setOpen(true);");
  });

  it("still closes after a pick, on Escape and on blur, and stays free text", () => {
    expect(picker).toContain("onPickRef.current?.(area);\n    setOpen(false);");
    expect(picker).toContain('event.key === "Escape"');
    expect(picker).toContain("setTimeout(() => setOpen(false), CLOSE_DELAY_MS)");
    expect(picker).not.toContain("onChange:");
  });
});

describe("autofill highlight fills the whole field", () => {
  it("colours the box, not only the narrower input", () => {
    expect(css).toMatch(/\.interactive-box:has\(input:-webkit-autofill[^{]*\{\s*background-color: #e8f0fe !important;/);
    expect(css).toMatch(/\.interactive-box input:-webkit-autofill[^{]*\{[^}]*0 0 0 1000px #e8f0fe inset/);
  });
});

describe("shipping note colour", () => {
  it("is black for the icon and the text, not blue", () => {
    const at = page.indexOf("shipping-note");
    const block = page.slice(at, at + 450);
    expect(block).toContain('className="text-black shrink-0 mt-[2px]"');
    expect(block).toContain('className="text-[11px] leading-5 text-black"');
    expect(block).not.toContain("text-blue");
  });
});
