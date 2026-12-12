import { getDb } from "@/lib/firebase";
import { kvGet, kvSet } from "@/lib/kv-cache";
import { getCachedCategoryFirstPage } from "@/lib/listingCache";

export const dynamic = "force-dynamic";

// First page (12 visible products) of a category, cached in KV. Cleared by /api/revalidate on product changes.
export async function GET(request) {
  const slug = new URL(request.url).searchParams.get("slug") || "";
  try {
    const result = await getCachedCategoryFirstPage(getDb, slug, { kvGet, kvSet });
    if (!result) return Response.json({ error: "invalid slug" }, { status: 400 });
    return Response.json(result.data, { headers: { "X-Cache": result.cache } });
  } catch (error) {
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
