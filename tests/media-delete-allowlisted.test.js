import { describe, expect, it } from "vitest";
import {
  classifyAllowlistedUrl, validateDeletePayload, findBatchReferences, planEntry,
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
});
