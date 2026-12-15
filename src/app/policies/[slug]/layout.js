// عنوان ووصف حقيقي لكل صفحة سياسة بدل وراثة عنوان الصفحة الرئيسية.
// يقرأ مستند السياسة من Firestore على السيرفر (نفس مصدر الصفحة نفسها)،
// ولو القراءة فشلت يرجع لعنوان معروف من قائمة السياسات.
import { getDb } from "@/lib/firebase";
import { getEdgeDb } from "@/lib/firebase-edge";
import { doc, getDoc } from "firebase/firestore/lite";
import { policyHtmlFor } from "@/lib/policies";

const FALLBACK_TITLES = {
  "shipping-policy": "سياسة الشحن والتوصيل",
  "refund-policy": "سياسة الاستبدال والاسترجاع",
  "terms-of-service": "الشروط والأحكام",
  "privacy-policy": "سياسة الخصوصية",
};

const isEdgeRuntime = typeof window === "undefined" && process.env.NEXT_RUNTIME === "edge";

export async function generateMetadata({ params }) {
  const { slug } = await params;
  let title = FALLBACK_TITLES[slug] || "سياسات WIND Shopping";
  let description = "";
  try {
    const db = isEdgeRuntime ? getEdgeDb() : getDb();
    const snap = await getDoc(doc(db, "Policies", slug));
    if (snap.exists()) {
      const data = snap.data();
      if (typeof data.title === "string" && data.title.trim()) title = data.title.trim();
      const text = String(policyHtmlFor(slug, data.htmlContent, data.updatedAt) || data.content || data.description || "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (text) description = text.substring(0, 160);
    }
  } catch (error) {
    console.error("Error fetching policy metadata:", error);
  }
  return {
    title: `${title} | WIND Shopping`,
    ...(description ? { description } : {}),
    alternates: { canonical: `https://windeg.com/policies/${encodeURIComponent(slug)}` },
  };
}

export default function PolicyLayout({ children }) {
  return children;
}
