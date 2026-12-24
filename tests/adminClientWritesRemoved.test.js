// Guards the move to server routes: the admin pages that used to write Orders
// and Customers from the browser must not write to Firestore any more, and must
// call the new routes instead. Also asserts nothing under src/app/admin still
// targets those two collections with a browser doc reference.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(resolve(process.cwd(), path), "utf8");

const WRITE_CALL = /\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction)\s*\(/;

const PAGES = [
  "src/app/admin/orders/page.js",
  "src/app/admin/orders/[id]/page.js",
  "src/app/admin/customers/page.js",
  "src/app/admin/customers/[email]/page.js",
];

describe("admin pages write through server routes only", () => {
  it.each(PAGES)("%s makes no Firestore write call", (path) => {
    const source = read(path);
    const match = source.match(WRITE_CALL);
    expect(match?.[0] ?? null).toBe(null);
  });

  it("orders list calls the order patch and bulk-delete routes", () => {
    const source = read("src/app/admin/orders/page.js");
    expect(source).toContain("/api/admin/orders/${encodeURIComponent(orderId)}");
    expect(source).toContain("/api/admin/orders/bulk-delete");
  });

  it("order detail calls the order patch route for both WhatsApp timestamps", () => {
    const source = read("src/app/admin/orders/[id]/page.js");
    expect(source).toContain("whatsapp_recovery");
    expect(source).toContain("whatsapp_confirmation");
    expect(source).toContain("/api/admin/orders/${encodeURIComponent(orderId)}");
  });

  it("customers list calls the backfill and bulk-delete routes", () => {
    const source = read("src/app/admin/customers/page.js");
    expect(source).toContain("/api/admin/customers/backfill");
    expect(source).toContain("/api/admin/customers/bulk-delete");
  });

  it("customer detail reads through the server route", () => {
    const source = read("src/app/admin/customers/[email]/page.js");
    expect(source).toContain("/api/admin/customers/${encodeURIComponent(decodedParam)}");
  });

  it("no admin page opens a browser document reference to Orders or Customers", () => {
    for (const path of PAGES) {
      const source = read(path);
      expect(source).not.toMatch(/doc\([^)]*["'](Orders|Customers)["']/);
    }
  });
});
