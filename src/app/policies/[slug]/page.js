// صفحة سياسة: التحقق من وجود السياسة على السيرفر قبل أي stream،
// عشان أي slug مش موجود يرجع 404 حقيقي بدل 200 (نفس اللي اتعمل لصفحات المنتجات في #223/#224).
// السياسات المعروفة في الكود (POLICY_SLUGS) دايماً شغالة، وأي سياسة تانية لازم يكون
// ليها مستند Policies/{slug} في Firestore.
import { notFound } from "next/navigation";
import { getDb } from "@/lib/firebase";
import { getEdgeDb } from "@/lib/firebase-edge";
import { doc, getDoc } from "firebase/firestore/lite";
import { POLICY_SLUGS } from "@/lib/policies";
import PolicyView from "./PolicyView";

const isEdgeRuntime = typeof window === "undefined" && process.env.NEXT_RUNTIME === "edge";

export default async function PolicyPage({ params }) {
  const { slug } = await params;
  if (POLICY_SLUGS.includes(slug)) return <PolicyView />;

  // خطأ Firestore (شبكة/صلاحيات) مش دليل إن السياسة مش موجودة — بيرتفع عشان يبان،
  // ومش بيتحوّل لـ404.
  const db = isEdgeRuntime ? getEdgeDb() : getDb();
  const snap = await getDoc(doc(db, "Policies", slug));
  if (!snap.exists()) notFound();
  return <PolicyView />;
}
