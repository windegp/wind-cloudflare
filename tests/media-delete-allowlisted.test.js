import { describe, expect, it } from "vitest";
import {
  classifyAllowlistedUrl, validateDeletePayload, findBatchReferences, planEntry,
  REFERENCE_COLLECTIONS, REFERENCE_SCAN_MAX_PAGES, archiveKeyFor,
} from "../src/lib/mediaDeleteAllowlisted.js";

const old = "https://media.windeg.com/products/old-name_abc.jpg";
describe("allowlisted media deletion", () => {
  it("accepts protected migrated names only via allowlist, rejects archive/ImageKit", () => {
    expect(classifyAllowlistedUrl(old)).toMatchObject({ ok: true, key: "products/old-name_abc.jpg" });
    expect(classifyAllowlistedUrl("https://media.windeg.com/migrated/products/x.jpg").reason)
      .toBe("migration_archive_is_immutable");
    expect(classifyAllowlistedUrl("https://ik.imagekit.io/windeg/x.jpg").reason).toBe("imagekit_not_r2");
    expect(classifyAllowlistedUrl("https://media.windeg.com/reviews/x.jpg").ok).toBe(false);
  });
  it("defaults to dry-run and requires confirm to execute", () => {
    const entries = [{ productId: "p1", oldUrl: old }];
    expect(validateDeletePayload({ entries }).dryRun).toBe(true);
    expect(validateDeletePayload({ entries, dryRun: false }).error).toBe("confirm_required");
    expect(validateDeletePayload({ entries, dryRun: false, confirm: "DELETE_OLD_PRODUCT_IMAGES" }).dryRun).toBe(false);
    expect(validateDeletePayload({ entries: [...entries, ...entries] }).error).toBe("duplicate_entry");
  });
  it("finds references in swatches/homepage and plans skip vs would_delete", () => {
    const entries = [{ productId: "p1", oldUrl: old },
      { productId: "p2", oldUrl: "https://media.windeg.com/products/free.jpg" }];
    const docs = [{ collection: "products", id: "p1",
      fields: { colorSwatches: { mapValue: { fields: { green: { stringValue: old } } } } } }];
    const refs = findBatchReferences(entries, docs);
    expect(planEntry(entries[0], refs)).toMatchObject({ action: "skipped", reason: "media_still_referenced" });
    expect(planEntry(entries[1], refs)).toMatchObject({ action: "would_delete" });
    expect(planEntry(entries[1], new Map()).reason).toBe("reference_check_unavailable");
  });
  it("scans Orders/Reviews/offers/notifications with page budgets past 3,000 docs", () => {
    for (const c of ["Orders", "Reviews", "offers", "notifications"]) {
      expect(REFERENCE_COLLECTIONS).toContain(c);
      // 300 docs/page: budget must clear the old 10-page/3,000-doc cap.
      expect(REFERENCE_SCAN_MAX_PAGES[c] * 300).toBeGreaterThan(3000);
    }
    for (const c of REFERENCE_COLLECTIONS) {
      expect(REFERENCE_SCAN_MAX_PAGES[c]).toBeGreaterThan(10);
    }
  });
  it("finds a reference inside an old order's lineItems image", () => {
    const entries = [{ productId: "p1", oldUrl: old }];
    const docs = [{ collection: "Orders", id: "WIND-1",
      fields: { lineItems: { arrayValue: { values: [
        { mapValue: { fields: { image: { stringValue: old } } } },
      ] } } } }];
    const refs = findBatchReferences(entries, docs);
    expect(planEntry(entries[0], refs)).toMatchObject({
      action: "skipped", reason: "media_still_referenced",
      referencedBy: ["Orders/WIND-1"],
    });
  });
  it("archive copies live outside products/ and can never be deleted here", () => {
    const key = archiveKeyFor("del-1", "products/old-name_abc.jpg");
    expect(key).toBe("archive/media-deletion/del-1/products/old-name_abc.jpg");
    expect(classifyAllowlistedUrl(`https://media.windeg.com/${key}`).ok).toBe(false);
  });
});
