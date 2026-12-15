// قراءة الأدلة من السيرفر: تعديلات الأدمن في Firestore (guides/{slug})
// تعلو على المحتوى الافتراضي المعتمد. القراءة بصلاحيات Service Account
// (قواعد Firestore لا تفتح كولكشن جديد للقراءة العامة بالضرورة)، وأي
// فشل يرجع بالافتراضي بدل كسر الصفحة.
import { cache } from "react";
import { firestoreAdminList, parseFirestoreDoc } from "./firestoreAdmin";
import {
  GUIDES_SECTION_DOC_ID,
  deletedGuides,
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

// قراءة واحدة لكل طلب: كولكشن guides يُقرأ مرة واحدة، ومنه تُشتق الأدلة
// والقسم والمواضيع المحذوفة. cache() بتخلي generateMetadata والصفحة
// (وأي مستهلك تاني في نفس الطلب) يشتركوا في نفس القراءة.
export const getGuidesData = cache(async () => {
  let stored = {};
  try {
    stored = await fetchStoredGuides();
  } catch (error) {
    console.error("Guides fetch failed, using defaults:", error?.message || error);
  }
  return {
    guides: mergeGuides(stored),
    section: mergeGuidesSection(stored[GUIDES_SECTION_DOC_ID]),
    deletedGuides: deletedGuides(stored),
    // المستندات الخام (سيرفر فقط) — حارس الحفظ بيسأل منها عن صاحب الـslug.
    storedDocs: stored,
  };
});

export async function getGuides() {
  return (await getGuidesData()).guides;
}

export async function getPublishedGuides() {
  return (await getGuidesData()).guides.filter((guide) => guide.published);
}

export async function getGuide(slug) {
  return (await getGuidesData()).guides.find((guide) => guide.slug === slug) || null;
}

// عنوان قسم «دليل الشراء» وعنوانه الفرعي (قابلان للتعديل من الأدمن).
export async function getGuidesSection() {
  return (await getGuidesData()).section;
}

// المواضيع المحذوفة (بعلامة حذف في Firestore) لعرضها في الأدمن واسترجاعها.
export async function getDeletedGuides() {
  return (await getGuidesData()).deletedGuides;
}
