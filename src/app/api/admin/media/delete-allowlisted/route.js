// POST /api/admin/media/delete-allowlisted
// { dryRun?: true (default), confirm?: "DELETE_OLD_PRODUCT_IMAGES",
//   entries: [{ productId, oldUrl }] }  (max 100)
// Deletes ONLY explicitly allowlisted old product images from R2, after a
// fail-closed reference scan of every collection that can hold an image
// URL (products/collections/categories/homepage/settings/policies/guides
// plus Orders/Reviews/offers/notifications). Dry-run unless
// dryRun:false + confirm. Before any file is deleted it is copied to
// archive/media-deletion/<auditId>/<key> in the same bucket and the copy
// is verified, so a mistaken deletion can be restored. Every execution
// writes a mediaDeletionAudit document before deleting and always closes
// it (finished / finished_with_failures / failed) — never left "started".
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { firestoreAdminListAll, firestoreAdminSet } from "@/lib/firestoreAdmin";
import {
  REFERENCE_COLLECTIONS, REFERENCE_SCAN_MAX_PAGES, archiveKeyFor,
  validateDeletePayload, findBatchReferences, planEntry,
} from "@/lib/mediaDeleteAllowlisted";

export const dynamic = "force-dynamic";

// Copy one object to its archive key and verify the copy before the
// original may be deleted. R2 bindings have no server-side copy, so this
// streams get -> put. Throws (leaving the original untouched) on any
// mismatch.
async function archiveObject(bucket, auditId, item) {
  const archiveKey = archiveKeyFor(auditId, item.key);
  const object = await bucket.get(item.key);
  if (!object) return { alreadyGone: true, archiveKey };
  await bucket.put(archiveKey, object.body, {
    httpMetadata: object.httpMetadata,
    customMetadata: {
      ...(object.customMetadata || {}),
      archivedFrom: item.key,
      auditId,
      productId: item.productId || "",
    },
  });
  const copy = await bucket.head(archiveKey);
  if (!copy || copy.size !== object.size) {
    throw new Error(`archive copy verification failed for ${item.key}`);
  }
  return { alreadyGone: false, archiveKey, size: object.size };
}

export async function POST(request) {
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: "invalid_json" }, { status: 400 }); }
  const { dryRun, entries, error } = validateDeletePayload(body);
  if (error) return NextResponse.json({ success: false, error }, { status: 400 });

  const auth = await verifyAdminPermission(request, PERMISSIONS.PRODUCTS_EDIT);
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401 });
  }

  let plan;
  try {
    const documents = [];
    const scanned = {};
    for (const collection of REFERENCE_COLLECTIONS) {
      const maxPages = REFERENCE_SCAN_MAX_PAGES[collection] || 20;
      const { documents: docs, truncated } =
        await firestoreAdminListAll(collection, { maxPages });
      if (truncated) throw new Error(`${collection} too large to scan`);
      scanned[collection] = docs.length;
      for (const d of docs) {
        documents.push({ collection, id: d.name.split("/").pop(), fields: d.fields || {} });
      }
    }
    const productIds = new Set(documents.filter((d) => d.collection === "products").map((d) => d.id));
    const references = findBatchReferences(entries, documents);
    plan = entries.map((entry) => productIds.has(entry.productId)
      ? planEntry(entry, references)
      : { ...entry, action: "skipped", reason: "product_not_found" });

    if (dryRun) return NextResponse.json({ success: true, dryRun: true, scanned, plan });
  } catch (err) {
    console.error("Allowlisted media deletion scan failed:", err?.message || err);
    return NextResponse.json({ success: false, error: "media_delete_failed" }, { status: 500 });
  }

  const auditId = `del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const results = [];
  try {
    await firestoreAdminSet("mediaDeletionAudit", auditId, {
      uid: auth.uid || "", startedAt: new Date().toISOString(), status: "started",
      plan: JSON.stringify(plan),
    });
    const { env } = await getCloudflareContext({ async: true });
    if (!env.WIND_MEDIA) throw new Error("WIND_MEDIA binding is unavailable");
    for (const item of plan) {
      if (item.action !== "would_delete") { results.push(item); continue; }
      try {
        const { alreadyGone, archiveKey } =
          await archiveObject(env.WIND_MEDIA, auditId, item);
        if (alreadyGone) { results.push({ ...item, action: "already_gone" }); continue; }
        await env.WIND_MEDIA.delete(item.key);
        results.push({ ...item, action: "deleted", archiveKey });
      } catch (err) {
        // One bad file must not abort the batch or leave the audit open:
        // record it and continue. The original is only deleted after a
        // verified archive copy, so a failure here never loses data.
        results.push({
          ...item, action: "failed",
          reason: String(err?.message || err).slice(0, 300),
        });
      }
    }
    const failures = results.filter((r) => r.action === "failed").length;
    await firestoreAdminSet("mediaDeletionAudit", auditId, {
      status: failures ? "finished_with_failures" : "finished",
      finishedAt: new Date().toISOString(),
      failures,
      results: JSON.stringify(results),
    });
    return NextResponse.json({
      success: failures === 0, dryRun: false, auditId, failures, results,
    });
  } catch (err) {
    console.error("Allowlisted media deletion failed:", err?.message || err);
    // Close the audit record even when execution itself blew up, with
    // whatever results were already produced.
    try {
      await firestoreAdminSet("mediaDeletionAudit", auditId, {
        status: "failed", finishedAt: new Date().toISOString(),
        error: String(err?.message || err).slice(0, 300),
        results: JSON.stringify(results),
      });
    } catch { /* audit write itself failed; original error stands */ }
    return NextResponse.json(
      { success: false, error: "media_delete_failed", auditId, results },
      { status: 500 },
    );
  }
}
