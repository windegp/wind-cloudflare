import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { resolveAlternates } from "next/dist/lib/metadata/resolvers/resolve-basics";
import { metadata as checkout } from "@/app/checkout/layout";
import { metadata as failure } from "@/app/failure/layout";
import { metadata as thankYou } from "@/app/thank-you/layout";

const read = (path) => readFileSync(new URL(`../src/app/${path}`, import.meta.url), "utf8");
const canonical = async (value, path) => (await resolveAlternates(
  { canonical: value }, new URL("https://windeg.com"), Promise.resolve(path), { trailingSlash: false },
)).canonical.url;

it("sets noindex and nofollow for checkout, thank-you, failure, and admin", () => {
  expect(checkout.robots).toEqual({ index: false, follow: false });
  expect(failure.robots).toEqual({ index: false, follow: false });
  expect(thankYou.robots).toEqual({ index: false, follow: false });
  expect(read("admin/layout.js")).toMatch(/robots:\s*\{\s*index: false, follow: false\s*\}/);
  expect(read("admin/AdminLayoutClient.js")).toMatch(/^"use client";/);
});

it("resolves the inherited canonical to the actual pathname without replacing explicit canonicals", async () => {
  const root = read("layout.js").match(/canonical: ['"]([^'"]+)['"]/)[1];
  expect(await canonical(root, "/")).toBe("https://windeg.com");
  expect(await canonical(root, "/failure")).toBe("https://windeg.com/failure");
  expect(await canonical(root, "/policies/refund-policy")).toBe("https://windeg.com/policies/refund-policy");
  expect(await canonical(checkout.alternates.canonical, "/checkout")).toBe("https://windeg.com/checkout");
  expect(await canonical(thankYou.alternates.canonical, "/thank-you")).toBe("https://windeg.com/thank-you");
  const admin = read("admin/layout.js").match(/canonical: ['"]([^'"]+)['"]/)[1];
  expect(await canonical(admin, "/admin")).toBe("https://windeg.com/admin");
  expect(await canonical(admin, "/admin/orders")).toBe("https://windeg.com/admin/orders");
  expect(await canonical("https://windeg.com/products/sample", "/products/sample")).toBe("https://windeg.com/products/sample");
});
