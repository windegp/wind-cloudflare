// Allowlisted R2 media deletion: pure validation + reference matching.
// A protected (migrated-name) file may be deleted ONLY when explicitly listed
// here, tied to a product, and no Firestore document references it anymore.
import { STORE_MEDIA_ORIGIN, IMAGEKIT_HOST } from "./media-utils.js";

export const DELETE_CONFIRM = "DELETE_OLD_PRODUCT_IMAGES";
export const MAX_DELETE_BATCH = 100;
export const REFERENCE_COLLECTIONS = Object.freeze([
  "products", "collections", "categories", "homepage", "settings",
  "Policies", "policies", "guides",
]);
const IMAGE_KEY = /^(?:uploads\/)?products\/[^/]+\.(?:jpg|jpeg|png|webp|gif)$/i;

export function classifyAllowlistedUrl(oldUrl) {
  let parsed;
  try { parsed = new URL(oldUrl); } catch { return { ok: false, reason: "invalid_url" }; }
  if (parsed.hostname.toLowerCase() === IMAGEKIT_HOST) return { ok: false, reason: "imagekit_not_r2" };
  if (parsed.origin !== STORE_MEDIA_ORIGIN) return { ok: false, reason: "not_managed_r2_media" };
  let key;
  try { key = decodeURIComponent(parsed.pathname.slice(1)); } catch { return { ok: false, reason: "invalid_url_path" }; }
  if (key.split("/").some((s) => /^(?:migrated|legacy)$/i.test(s) || s === ".." || s === ".")) {
    return { ok: false, reason: "migration_archive_is_immutable" };
  }
  if (!IMAGE_KEY.test(key)) return { ok: false, reason: "not_a_product_image_key" };
  return { ok: true, key, fileName: key.split("/").pop() };
}

export function validateDeletePayload(body) {
  if (!body || typeof body !== "object" || !Array.isArray(body.entries) || !body.entries.length) {
    return { error: "entries_required" };
  }
  if (body.entries.length > MAX_DELETE_BATCH) return { error: "batch_too_large" };
  const dryRun = body.dryRun !== false; // default dry-run; execution is opt-in
  if (!dryRun && body.confirm !== DELETE_CONFIRM) return { error: "confirm_required" };
  const entries = [];
  const seen = new Set();
  for (const e of body.entries) {
    const productId = typeof e?.productId === "string" ? e.productId
      : Array.isArray(e?.products) && typeof e.products[0] === "string" ? e.products[0] : "";
    const oldUrl = typeof e?.oldUrl === "string" ? e.oldUrl : "";
    if (!productId || !oldUrl) return { error: "entry_requires_productId_and_oldUrl" };
    if (seen.has(oldUrl)) return { error: "duplicate_entry" };
    seen.add(oldUrl);
    entries.push({ productId, oldUrl });
  }
  return { dryRun, entries };
}

// documents: [{ collection, id, fields }] raw Firestore REST docs.
// A file is referenced if its file name appears anywhere in any document
// (gallery, colorSwatches, seo, homepage cards, guide/policy HTML...).
export function findBatchReferences(entries, documents) {
  const texts = documents.map((d) => ({
    collection: d.collection, id: d.id,
    text: JSON.stringify(d.fields || {}),
  }));
  const result = new Map();
  for (const entry of entries) {
    const c = classifyAllowlistedUrl(entry.oldUrl);
    if (!c.ok) { result.set(entry.oldUrl, { referenced: false, locations: [] }); continue; }
    const names = [...new Set([c.fileName, encodeURIComponent(c.fileName)])];
    const locations = texts
      .filter((t) => names.some((n) => t.text.includes(n)))
      .map(({ collection, id }) => ({ collection, document: id }));
    result.set(entry.oldUrl, { referenced: locations.length > 0, locations });
  }
  return result;
}

export function planEntry(entry, references) {
  const c = classifyAllowlistedUrl(entry.oldUrl);
  if (!c.ok) return { ...entry, action: "skipped", reason: c.reason };
  const ref = references.get(entry.oldUrl);
  if (!ref) return { ...entry, key: c.key, action: "skipped", reason: "reference_check_unavailable" };
  if (ref.referenced) {
    return { ...entry, key: c.key, action: "skipped", reason: "media_still_referenced",
      referencedBy: [...new Set(ref.locations.map((l) => `${l.collection}/${l.document}`))] };
  }
  return { ...entry, key: c.key, action: "would_delete" };
}
