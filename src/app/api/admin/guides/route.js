// ============================================
// 📚 ADMIN GUIDES API — إدارة «دليل الشراء» من لوحة التحكم
// ============================================
// كتابات الأدمن من المتصفح لغير المالك تفشل بصمت بسبب قواعد Firestore،
// فالحفظ هنا عبر السيرفر (Service Account) مثل /api/admin/seo-fields.
//   GET  /api/admin/guides -> { guides, section }
//   POST /api/admin/guides -> { action: "save-guide" | "delete-guide" | "save-section", ... }
// الصلاحية: content.edit (نفس صلاحية إدارة الواجهة والصفحات).
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import { kvDeleteManyReport } from "@/lib/kv-cache";
import { SITEMAP_KV_KEY } from "@/lib/sitemapCache";
import {
  GUIDES_SECTION_DOC_ID,
  guideSlugOwner,
  validateGuidePayload,
  validateGuidesSectionPayload,
} from "@/lib/guides";
import { getGuidesData } from "@/lib/guidesServer";

export const dynamic = "force-dynamic";

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

async function refreshSite(slug) {
  revalidatePath("/guides");
  if (slug) revalidatePath(`/guides/${slug}`);
  revalidatePath("/");
  await kvDeleteManyReport([SITEMAP_KV_KEY]).catch(() => {});
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, PERMISSIONS.CONTENT_EDIT);
  if (!auth.ok) return authError(auth);
  const { guides, section, deletedGuides } = await getGuidesData();
  return NextResponse.json({ success: true, data: { guides, section, deletedGuides } });
}

export async function POST(request) {
  const auth = await verifyAdminPermission(request, PERMISSIONS.CONTENT_EDIT);
  if (!auth.ok) return authError(auth);

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "invalid_json" }, { status: 400 });
  }

  const action = body?.action || "save-guide";
  const updatedAt = new Date().toISOString();

  try {
    if (action === "save-section") {
      const { section, error } = validateGuidesSectionPayload(body.section || body);
      if (error) return NextResponse.json({ success: false, error }, { status: 400 });
      await firestoreAdminSet("guides", GUIDES_SECTION_DOC_ID, { ...section, updatedAt });
      await refreshSite();
      return NextResponse.json({ success: true, data: { section, updatedAt } });
    }

    if (action === "delete-guide") {
      const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
      if (!slug || slug === GUIDES_SECTION_DOC_ID) {
        return NextResponse.json({ success: false, error: "invalid_slug" }, { status: 400 });
      }
      // حذف ناعم لكل موضوع (حتى المضاف): المستند بيفضل بعلامة deleted
      // فيقدر الأدمن يرجّعه من قائمة المحذوفة.
      await firestoreAdminSet("guides", slug, { slug, deleted: true, updatedAt });
      await refreshSite(slug);
      return NextResponse.json({ success: true, data: { slug, deleted: true, updatedAt } });
    }

    if (action === "restore-guide") {
      const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
      if (!slug || slug === GUIDES_SECTION_DOC_ID) {
        return NextResponse.json({ success: false, error: "invalid_slug" }, { status: 400 });
      }
      await firestoreAdminSet("guides", slug, { slug, deleted: false, updatedAt });
      await refreshSite(slug);
      return NextResponse.json({ success: true, data: { slug, restored: true, updatedAt } });
    }

    const originalSlug =
      typeof body.originalSlug === "string" ? body.originalSlug.trim().toLowerCase() : "";
    const { guide, error } = validateGuidePayload(body.guide || body);
    if (error) return NextResponse.json({ success: false, error }, { status: 400 });
    const { slug, ...fields } = guide;

    // حارس الـslug: موضوع جديد ممنوع ياخد رابط موضوع موجود (أساسي أو مضاف)
    // أو موضوع محذوف — الحفظ كان بيكتب فوق نص الموضوع القديم ويضيّعه.
    const { storedDocs } = await getGuidesData();
    const owner = guideSlugOwner(storedDocs, slug);
    if (owner === "deleted") {
      return NextResponse.json({ success: false, error: "slug_taken:deleted" }, { status: 409 });
    }
    if (originalSlug && originalSlug !== slug) {
      return NextResponse.json({ success: false, error: "slug_rename_not_allowed" }, { status: 400 });
    }
    if (!originalSlug && owner) {
      return NextResponse.json({ success: false, error: `slug_taken:${owner}` }, { status: 409 });
    }

    if (!fields.publishedAt) fields.publishedAt = updatedAt.slice(0, 10);
    await firestoreAdminSet("guides", slug, { slug, ...fields, deleted: false, updatedAt });
    await refreshSite(slug);
    return NextResponse.json({ success: true, data: { slug, updatedAt } });
  } catch (writeError) {
    console.error("Guide save failed:", writeError?.message || writeError);
    return NextResponse.json({ success: false, error: "save_failed" }, { status: 500 });
  }
}
