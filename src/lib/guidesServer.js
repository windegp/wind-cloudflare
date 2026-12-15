// قراءة الأدلة من السيرفر: تعديلات الأدمن في Firestore (guides/{slug})
// تعلو على المحتوى الافتراضي المعتمد. القراءة بصلاحيات Service Account
// (قواعد Firestore لا تفتح كولكشن جديد للقراءة العامة بالضرورة)، وأي
// فشل يرجع بالافتراضي بدل كسر الصفحة.
import { firestoreAdminList, parseFirestoreDoc } from "./firestoreAdmin";
import {
  GUIDES_SECTION_DOC_ID,
  mergeGuides,
  mergeGuidesSection,
} from "./guides";

async function fetchStoredGuides() {
  const docs = await firestoreAdminList("guides");
  const storedBySlug = {};
  for (const doc of docs) {
    const parsed = parseFirestoreDoc(doc);
    if (parsed?._id) storedBySlug[parsed._id] = parsed;
  }
  return storedBySlug;
}

export async function getGuides() {
  try {
    return mergeGuides(await fetchStoredGuides());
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

// عنوان قسم «دليل الشراء» في الرئيسية وعنوانه الفرعي (قابلان للتعديل من الأدمن).
export async function getGuidesSection() {
  try {
    const stored = await fetchStoredGuides();
    return mergeGuidesSection(stored[GUIDES_SECTION_DOC_ID]);
  } catch (error) {
    console.error("Guides section fetch failed, using defaults:", error?.message || error);
    return mergeGuidesSection();
  }
}
