// POST /api/admin/media/delete-allowlisted
// { dryRun?: true (default), confirm?: "DELETE_OLD_PRODUCT_IMAGES",
//   entries: [{ productId, oldUrl }] }  (max 100)
// Deletes ONLY explicitly allowlisted old product images from R2, after a
// fail-closed reference scan of products/collections/categories/homepage/
// settings/policies/guides. Dry-run unless dryRun:false + confirm.
// Every execution writes a mediaDeletionAudit document before deleting.
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { firestoreAdminListAll, firestoreAdminSet } from "@/lib/firestoreAdmin";
import {
  REFERENCE_COLLECTIONS, validateDeletePayload, findBatchReferences, planEntry,
} from "@/lib/mediaDeleteAllowlisted";

export const dynamic = "force-dynamic";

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

  try {
    const documents = [];
    for (const collection of REFERENCE_COLLECTIONS) {
      const { documents: docs, truncated } = await firestoreAdminListAll(collection);
      if (truncated) throw new Error(`${collection} too large to scan`);
      for (const d of docs) {
        documents.push({ collection, id: d.name.split("/").pop(), fields: d.fields || {} });
      }
    }
    const productIds = new Set(documents.filter((d) => d.collection === "products").map((d) => d.id));
    const references = findBatchReferences(entries, documents);
    const plan = entries.map((entry) => productIds.has(entry.productId)
      ? planEntry(entry, references)
      : { ...entry, action: "skipped", reason: "product_not_found" });

    if (dryRun) return NextResponse.json({ success: true, dryRun: true, plan });

    const auditId = `del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await firestoreAdminSet("mediaDeletionAudit", auditId, {
      uid: auth.uid || "", startedAt: new Date().toISOString(), status: "started",
      plan: JSON.stringify(plan),
    });
    const { env } = await getCloudflareContext({ async: true });
    if (!env.WIND_MEDIA) throw new Error("WIND_MEDIA binding is unavailable");
    const results = [];
    for (const item of plan) {
      if (item.action !== "would_delete") { results.push(item); continue; }
      const head = await env.WIND_MEDIA.head(item.key);
      if (!head) { results.push({ ...item, action: "already_gone" }); continue; }
      await env.WIND_MEDIA.delete(item.key);
      results.push({ ...item, action: "deleted" });
    }
    await firestoreAdminSet("mediaDeletionAudit", auditId, {
      status: "finished", finishedAt: new Date().toISOString(),
      results: JSON.stringify(results),
    });
    return NextResponse.json({ success: true, dryRun: false, auditId, results });
  } catch (err) {
    console.error("Allowlisted media deletion failed:", err?.message || err);
    return NextResponse.json({ success: false, error: "media_delete_failed" }, { status: 500 });
  }
}
