// هوية ثابتة لكل صف في محرر «دليل الشراء».
// المسودة الجديدة بتاخد draftId قبل ما يبقى لها مستند محفوظ، فالاختيار
// والتعديل بيتم بالهوية مش بالـslug. ده بيمنع إن صفّين بنفس الـslug
// (مسودة + موضوع موجود) يتلخبطوا أو يتعدّلوا مع بعض.
export function entryKey(entry) {
  return entry?.draftId || entry?.slug || "";
}

export function findEntry(entries, key) {
  return (entries || []).find((entry) => entryKey(entry) === key) || null;
}

// مسودة جديدة بـslug مش مستخدم في القائمة الحالية.
export function nextDraftSlug(takenSlugs = [], now = Date.now()) {
  const taken = new Set((takenSlugs || []).filter(Boolean));
  const base = `guide-${now.toString(36)}`;
  let slug = base;
  let n = 1;
  while (taken.has(slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

// هل الـslug مستخدم في صف تاني غير الصف الحالي؟
export function slugTakenLocally(entries, slug, key) {
  return (entries || []).some(
    (entry) => entryKey(entry) !== key && entry.slug === slug,
  );
}
