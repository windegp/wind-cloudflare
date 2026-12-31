import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  findPickedArea,
  resolveCheckoutBostaArea,
  sanitizeBostaAreaFields,
} from "../src/lib/bostaCheckoutArea";
import { persistVerifiedCheckout } from "../src/lib/durableCheckout";
import { storedBostaArea } from "../src/lib/bostaZones";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

const ALEX = "Jrb6X6ucjiYgMP4T7";
const CAIRO = "FceDyHXwpSYYF9zGW";
const ENTRIES = [
  { name: "سموحة", zone: "سموحة", governorate: "الإسكندرية", cityId: ALEX, zoneId: "z1", districtId: "d1" },
  { name: "سموحة", zone: "سموحة", governorate: "القاهرة", cityId: CAIRO, zoneId: "z2", districtId: "d2" },
  { name: "المعادي", zone: "المعادي", governorate: "القاهرة", cityId: CAIRO, zoneId: "z3", districtId: "d3" },
  { name: "بدون منطقة", zone: "", governorate: "القاهرة", cityId: CAIRO, zoneId: "", districtId: "d4" },
];

describe("findPickedArea", () => {
  it("matches the picked name inside the same governorate only", () => {
    expect(findPickedArea(ENTRIES, { city: "سموحة", governorate: "الإسكندرية" })).toMatchObject({
      cityId: ALEX, zoneId: "z1", districtId: "d1",
    });
    expect(findPickedArea(ENTRIES, { city: "سموحة", governorate: "القاهرة" })).toMatchObject({ districtId: "d2" });
  });

  it("returns null when two different districts share the normalized name", () => {
    const twins = [...ENTRIES, { ...ENTRIES[2], districtId: "d9", zoneId: "z9" }];
    expect(findPickedArea(twins, { city: "المعادي", governorate: "القاهرة" })).toBeNull();
  });

  it("returns null for edited text, other governorates, or entries without a zone", () => {
    expect(findPickedArea(ENTRIES, { city: "سموحه الجديدة", governorate: "الإسكندرية" })).toBeNull();
    expect(findPickedArea(ENTRIES, { city: "المعادي", governorate: "الإسكندرية" })).toBeNull();
    expect(findPickedArea(ENTRIES, { city: "بدون منطقة", governorate: "القاهرة" })).toBeNull();
    expect(findPickedArea(ENTRIES, { city: "", governorate: "القاهرة" })).toBeNull();
    expect(findPickedArea(null, { city: "سموحة", governorate: "القاهرة" })).toBeNull();
  });
});

describe("resolveCheckoutBostaArea", () => {
  it("returns order fields marked as customer-picked that send-to-bosta can read", async () => {
    const fields = await resolveCheckoutBostaArea(
      { city: "المعادي", governorate: "القاهرة" },
      { getDirectory: async () => ENTRIES },
    );
    expect(fields).toMatchObject({
      bostaAreaCityId: CAIRO, bostaAreaZoneId: "z3", bostaAreaDistrictId: "d3", bostaAreaSource: "customer",
    });
    expect(storedBostaArea(fields)).toMatchObject({ cityId: CAIRO, zoneId: "z3", districtId: "d3" });
  });

  it("never throws: a failing or slow directory means no ids", async () => {
    expect(await resolveCheckoutBostaArea({ city: "المعادي", governorate: "القاهرة" }, {
      getDirectory: async () => { throw new Error("down"); },
    })).toBeNull();
    expect(await resolveCheckoutBostaArea({ city: "المعادي", governorate: "القاهرة" }, {
      getDirectory: () => new Promise(() => {}), timeoutMs: 20,
    })).toBeNull();
  });
});

describe("sanitizeBostaAreaFields", () => {
  it("keeps valid fields and drops garbage", () => {
    const good = { bostaAreaCityId: CAIRO, bostaAreaZoneId: "z3", bostaAreaDistrictId: "d3" };
    expect(sanitizeBostaAreaFields(good)).toMatchObject({ bostaAreaDistrictId: "d3", bostaAreaSource: "customer" });
    expect(sanitizeBostaAreaFields({ ...good, bostaAreaCityId: "nope" })).toEqual({});
    expect(sanitizeBostaAreaFields({ ...good, bostaAreaDistrictId: "a b<script>" })).toEqual({});
    expect(sanitizeBostaAreaFields(undefined)).toEqual({});
  });
});

describe("wiring", () => {
  it("the checkout route overrides anything the browser sent and the persist step only writes sanitized fields", () => {
    const route = read("../src/app/api/checkout-attempt/route.js");
    expect(route).toContain("persistVerifiedCheckout({ ...body, bostaAreaFields: bostaAreaFields || undefined, meta }");
    const durable = read("../src/lib/durableCheckout.js");
    expect(durable).toContain("sanitizeBostaAreaFields(input.bostaAreaFields)");
    expect(durable).toContain("...bostaArea,");
    // not part of the fingerprint, the quote check or the payment path
    expect(durable).not.toMatch(/checkoutFingerprint\(\{[^}]*bostaArea/);
  });

  it("send-to-bosta already prefers stored ids over text matching and keeps the unmapped fallback", () => {
    const send = read("../src/app/api/admin/orders/[id]/send-to-bosta/route.js");
    expect(send).toContain("storedBostaArea(order)");
    expect(send).toContain('fail("bosta_zone_unmapped", 400');
  });
});
