// حفظ صفحات السياسات عبر السيرفر (Service Account)، لأن كتابات
// الأدمن من المتصفح لغير المالك تفشل بصمت بسبب قواعد Firestore —
// نفس نمط /api/admin/guides و/api/admin/seo-fields.
//   POST /api/admin/policies -> { slug, htmlContent }
// الصلاحية: content.edit (نفس صلاحية /admin/settings).
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { PERMISSIONS } from "@/lib/rbac";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import { validatePolicyPayload } from "@/lib/policies";

export const dynamic = "force-dynamic";

export async function POST(request) {
  const auth = await verifyAdminPermission(request, PERMISSIONS.CONTENT_EDIT);
  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "invalid_json" }, { status: 400 });
  }

  const { slug, htmlContent, error } = validatePolicyPayload(body);
  if (error) return NextResponse.json({ success: false, error }, { status: 400 });

  const updatedAt = new Date().toISOString();
  try {
    await firestoreAdminSet("Policies", slug, { htmlContent, updatedAt });
  } catch (err) {
    console.error("Policy save failed:", err?.message || err);
    return NextResponse.json({ success: false, error: "save_failed" }, { status: 500 });
  }

  revalidatePath(`/policies/${slug}`);
  revalidatePath("/policies");
  return NextResponse.json({ success: true, data: { slug, updatedAt } });
}
