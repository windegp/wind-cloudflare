import { describe, expect, it } from "vitest";
import {
  isSafeContentHref,
  parseCollectionContent,
  parseInlineLinks,
} from "@/lib/collectionContent";

describe("parseCollectionContent", () => {
  it("returns no blocks for empty content", () => {
    expect(parseCollectionContent("")).toEqual([]);
    expect(parseCollectionContent(null)).toEqual([]);
    expect(parseCollectionContent("   \n  ")).toEqual([]);
  });

  it("keeps legacy plain text as paragraphs", () => {
    const blocks = parseCollectionContent("سطر أول\nسطر ثانٍ\n\nفقرة جديدة");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({
      type: "paragraph",
      segments: [{ type: "text", text: "سطر أول سطر ثانٍ" }],
    });
    expect(blocks[1].segments[0].text).toBe("فقرة جديدة");
  });

  it("parses headings and lists", () => {
    const blocks = parseCollectionContent(
      "## إزاي تختاري البوليرو\n### الطول\n- قصير فوق الدريس\n- طويل للكارديجان\n\nنص أخير",
    );
    expect(blocks.map((b) => b.type)).toEqual(["heading", "heading", "list", "paragraph"]);
    expect(blocks[0].level).toBe(2);
    expect(blocks[1].level).toBe(3);
    expect(blocks[2].items).toHaveLength(2);
  });

  it("parses internal links inside paragraphs and headings", () => {
    const blocks = parseCollectionContent(
      "شوفي [تشكيلة الشتاء](/collections/new-arrivals) وكمان [التخفيضات](https://windeg.com/collections/women-sale).",
    );
    const links = blocks[0].segments.filter((s) => s.type === "link");
    expect(links).toEqual([
      { type: "link", text: "تشكيلة الشتاء", href: "/collections/new-arrivals" },
      { type: "link", text: "التخفيضات", href: "https://windeg.com/collections/women-sale" },
    ]);
  });

  it("never turns external or script URLs into links", () => {
    const segments = parseInlineLinks(
      "[خارجي](https://example.com) و[خبيث](javascript:alert) و[مزدوج](//evil.com)",
    );
    expect(segments.every((s) => s.type === "text")).toBe(true);
    expect(isSafeContentHref("/collections/bolero")).toBe(true);
    expect(isSafeContentHref("//evil.com")).toBe(false);
    expect(isSafeContentHref("https://windeg.com.evil.com/x")).toBe(false);
  });

  it("keeps legitimate internal and windeg.com links working", () => {
    expect(isSafeContentHref("/collections/bolero")).toBe(true);
    expect(isSafeContentHref("/collections/women-sale?sort=new")).toBe(true);
    expect(isSafeContentHref("https://windeg.com/collections/bolero")).toBe(true);
    expect(isSafeContentHref("https://www.windeg.com/collections/bolero")).toBe(true);
    expect(isSafeContentHref("https://windeg.com")).toBe(true);
    const segments = parseInlineLinks("شوفي [البوليرو](/collections/bolero)");
    expect(segments.filter((s) => s.type === "link")).toEqual([
      { type: "link", text: "البوليرو", href: "/collections/bolero" },
    ]);
  });

  it("rejects backslash, protocol-relative and smuggled hrefs", () => {
    const rejected = [
      "/collections\\bolero",
      "\\\\evil.com",
      "/\\evil.com",
      "\\/evil.com",
      "https:\\\\windeg.com/collections/bolero",
      "https://windeg.com\\@evil.com/",
      "javascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "//evil.com",
      "https://evil.com",
      "https://windeg.com@evil.com/",
      "https://user@windeg.com/collections/bolero",
      "http://windeg.com/collections/bolero",
      "/%2fevil.com",
      "/%5cevil.com",
      "/collections/%2e%2e%2fadmin",
      " /collections/bolero",
      "/collections/bolero ",
      "/collections/bolero\t",
      "java\tscript:alert(1)",
      "collections/bolero",
    ];
    for (const href of rejected) {
      expect(isSafeContentHref(href), href).toBe(false);
    }
    const segments = parseInlineLinks(
      "[أ](/\\evil.com) و[ب](\\\\evil.com) و[ج](https://windeg.com@evil.com/)",
    );
    expect(segments.every((s) => s.type === "text")).toBe(true);
  });
});
