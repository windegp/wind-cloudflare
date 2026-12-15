// قراءة الأدلة من السيرفر: تعديلات الأدمن في Firestore (guides/{slug})
// تعلو على المحتوى الافتراضي المعتمد. القراءة بصلاحيات Service Account
// (قواعد Firestore لا تفتح كولكشن جديد للقراءة العامة بالضرورة)، وأي
// فشل يرجع بالافتراضي بدل كسر الصفحة.
import { firestoreAdminList, parseFirestoreDoc } from "./firestoreAdmin";
import { mergeGuides } from "./guides";

export async function getGuides() {
  try {
    const docs = await firestoreAdminList("guides");
    const storedBySlug = {};
    for (const doc of docs) {
      const parsed = parseFirestoreDoc(doc);
      if (parsed?._id) storedBySlug[parsed._id] = parsed;
    }
    return mergeGuides(storedBySlug);
  } catch (error) {
    console.error("Guides fetch failed, using defaults:", error?.message || error);
    return mergeGuides();
  }
}

export async function getPublishedGuides() {
  return (await getGuides()).filter((guide) => guide.published);
}

export async function getGuide(slug) {
  const guides = await getGuides();
  return guides.find((guide) => guide.slug === slug) || null;
}
