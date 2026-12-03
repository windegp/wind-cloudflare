// Autofill from other sites writes the city in English ("Cairo", "Smouha").
// The Bosta directory is Arabic, so those queries used to return nothing and
// the suggestion list never opened. These aliases translate the query only —
// the field and the saved order keep exactly what the customer sees.
import { describe, expect, it } from "vitest";

import { isLatinQuery, translateAreaQuery } from "@/lib/areaQueryAliases";

describe("isLatinQuery", () => {
  it("spots English text from autofill", () => {
    expect(isLatinQuery("Cairo")).toBe(true);
    expect(isLatinQuery("Smouha")).toBe(true);
    expect(isLatinQuery("6th of October")).toBe(true);
  });

  it("leaves Arabic and empty values alone", () => {
    expect(isLatinQuery("سموحة")).toBe(false);
    expect(isLatinQuery("")).toBe(false);
    expect(isLatinQuery("سموحة Cairo")).toBe(false);
    expect(isLatinQuery(undefined)).toBe(false);
  });
});

describe("translateAreaQuery", () => {
  it("maps governorates the customer's browser may have filled", () => {
    expect(translateAreaQuery("Cairo")).toBe("القاهرة");
    expect(translateAreaQuery("cairo")).toBe("القاهرة");
    expect(translateAreaQuery("Alexandria")).toBe("الإسكندرية");
    expect(translateAreaQuery("Giza")).toBe("الجيزة");
    expect(translateAreaQuery("Port Said")).toBe("بورسعيد");
  });

  it("maps the common districts", () => {
    expect(translateAreaQuery("Smouha")).toBe("سموحة");
    expect(translateAreaQuery("Nasr City")).toBe("مدينة نصر");
    expect(translateAreaQuery("Maadi")).toBe("المعادي");
    expect(translateAreaQuery("6th of October")).toBe("٦ أكتوبر");
  });

  it("drops a trailing country or extra word", () => {
    expect(translateAreaQuery("Cairo, Egypt")).toBe("القاهرة");
    expect(translateAreaQuery("Smouha Alexandria")).toBe("سموحة");
  });

  it("leaves Arabic text untouched", () => {
    expect(translateAreaQuery("سموحة")).toBe("سموحة");
    expect(translateAreaQuery("  المعادي ")).toBe("المعادي");
  });

  it("leaves unknown English alone instead of inventing a name", () => {
    expect(translateAreaQuery("Nowhereville")).toBe("Nowhereville");
    expect(translateAreaQuery("")).toBe("");
  });
});
