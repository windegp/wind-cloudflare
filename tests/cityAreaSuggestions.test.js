// Server-render checks for the checkout area suggestions panel: white,
// minimal, RTL, scrollable, and silent when there is nothing to show.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CityAreaSuggestions from "@/components/checkout/CityAreaSuggestions";

const ITEMS = [
  { name: "الدقي", zone: "الدقي" },
  { name: "المهندسين", zone: "العجوزة" },
];

function render(props) {
  return renderToStaticMarkup(
    React.createElement(CityAreaSuggestions, {
      governorate: "القاهرة",
      onPick: () => {},
      onHighlight: () => {},
      ...props,
    }),
  );
}

describe("CityAreaSuggestions", () => {
  it("renders nothing while closed", () => {
    expect(render({ open: false, items: ITEMS })).toBe("");
  });

  it("renders the areas RTL with the zone as a second line", () => {
    const html = render({ open: true, items: ITEMS, highlight: 0 });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('role="listbox"');
    expect(html).toContain("الدقي");
    expect(html).toContain("المهندسين");
    expect(html).toContain("العجوزة");
    expect(html).toContain("مناطق القاهرة");
    expect(html).toContain('aria-selected="true"');
  });

  it("keeps the list scrollable with a fade over the cut rows", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      name: `منطقة ${index}`,
      zone: "حي",
    }));
    const html = render({ open: true, items: many });
    expect(html).toContain("area-suggest-list");
    expect(html).toContain("overflow-y-auto");
    expect(html).toContain("bg-gradient-to-t from-white");
  });

  it("shows skeleton rows while loading", () => {
    const html = render({ open: true, items: [], loading: true });
    expect(html).toContain("animate-pulse");
    expect(html).toContain("مناطق القاهرة");
  });

  it("never prints a 'not found' message", () => {
    const html = render({ open: true, items: [], loading: false });
    expect(html).toBe("");
    expect(html).not.toContain("مش موجود");
  });

  it("adds the filter hint when the list is cut", () => {
    const html = render({ open: true, items: ITEMS, truncated: true });
    expect(html).toContain("اكتب اسم المنطقة");
  });

  it("marks every row as a button so it never submits the form", () => {
    const html = render({ open: true, items: ITEMS });
    expect((html.match(/type="button"/g) || []).length).toBe(ITEMS.length);
  });
});
