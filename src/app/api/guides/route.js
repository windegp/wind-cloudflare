// قائمة الأدلة المنشورة لقسم الصفحة الرئيسية (عناوين ومقتطفات فقط).
import { NextResponse } from "next/server";
import { getPublishedGuides } from "@/lib/guidesServer";

export const revalidate = 3600;

export async function GET() {
  const guides = await getPublishedGuides();
  return NextResponse.json({
    success: true,
    data: guides.map(({ slug, title, excerpt }) => ({ slug, title, excerpt })),
  });
}
