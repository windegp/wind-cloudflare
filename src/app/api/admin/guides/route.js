// ============================================
// 📚 ADMIN GUIDES API — تعديل أدلة الشراء من لوحة التحكم
// ============================================
// كتابات الأدمن من المتصفح لغير المالك تفشل بصمت بسبب قواعد Firestore،
// فالحفظ هنا عبر السيرفر (Service Account) مثل /api/admin/seo-fields.
//   GET  /api/admin/guides  -> الأدلة الثلاثة مدمجة (افتراضي + تعديلات)
//   POST /api/admin/guides  -> حفظ دليل واحد في guides/{slug}
// الصلاحية: content.edit (نفس صلاحية إدارة الواجهة والصفحات).
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import { kvDeleteManyReport } from "@/lib/kv-cache";
import { SITEMAP_KV_KEY } from "@/lib/sitemapCache";
import { validateGuidePayload } from "@/lib/guides";
import { getGuides } from "@/lib/guidesServer";

export const dynamic = "force-dynamic";

function authError(auth) {
  return NextResponse.json(
    { success: false, error: auth.reason || "unauthorized" },
    { status: auth.status === 403 ? 403 : 401 },
  );
}

export async function GET(request) {
  const auth = await verifyAdminPermission(request, PERMISSIONS.CONTENT_EDIT);
  if (!auth.ok) return authError(auth);
  return NextResponse.json({ success: true, data: await getGuides() });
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

  const { guide, error } = validateGuidePayload(body);
  if (error) {
    return NextResponse.json({ success: false, error }, { status: 400 });
  }

  const { slug, ...fields } = guide;
  const updatedAt = new Date().toISOString();
  try {
    await firestoreAdminSet("guides", slug, { slug, ...fields, updatedAt });
  } catch (writeError) {
    console.error("Guide save failed:", writeError?.message || writeError);
    return NextResponse.json({ success: false, error: "save_failed" }, { status: 500 });
  }

  // النص الجديد يظهر فورًا: إعادة توليد الصفحات ومسح كاش الـsitemap.
  revalidatePath("/guides");
  revalidatePath(`/guides/${slug}`);
  revalidatePath("/");
  await kvDeleteManyReport([SITEMAP_KV_KEY]).catch(() => {});

  return NextResponse.json({ success: true, data: { slug, updatedAt } });
}
