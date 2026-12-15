// رسائل أخطاء الأدمن بالعربي: أكواد التحقق بترجع من /api/admin/guides
// زي missing_image أو missing_field:title، وبدل ما تتطبع خام في اللوحة
// بنترجمها لجملة قصيرة تقول للإسلام بالظبط إيه اللي محتاج يتصلح.
const FIELD_LABELS = {
  title: "عنوان الموضوع",
  seoTitle: "عنوان SEO",
  seoDescription: "الوصف التعريفي (SEO)",
  excerpt: "الوصف المختصر",
  body: "نص الموضوع",
  imageMobile: "صورة الهاتف",
  imageDesktop: "صورة الديسكتوب",
  slug: "رابط الموضوع",
  subtitle: "العنوان الفرعي",
};

const SIMPLE = {
  missing_image: "الموضوع لازم يكون له صورة واحدة على الأقل (هاتف أو ديسكتوب).",
  invalid_slug: "رابط الموضوع غير صالح: حروف إنجليزية صغيرة وأرقام وشُرَط بس، من غير مسافات.",
  invalid_payload: "البيانات المرسلة ناقصة. أعد تحميل الصفحة وحاول تاني.",
  invalid_json: "البيانات المرسلة غير مقروءة. أعد تحميل الصفحة وحاول تاني.",
  save_failed: "تعذر الحفظ على السيرفر. جرّب تاني بعد لحظات.",
  unauthorized: "انتهت الجلسة أو الصلاحية. سجّل الدخول من جديد.",
  invalid_image_position: "تمركز الصورة غير صالح: حرّك المنزلق بين 0 و100 وحاول تاني.",
  unknown_guide_slug: "الموضوع غير معروف. أعد تحميل الصفحة وحاول تاني.",
  slug_rename_not_allowed: "لا يمكن تغيير رابط موضوع موجود بعد الحفظ. أنشئ موضوعًا جديدًا برابط جديد.",
  "slug_taken:builtin": "الرابط مستخدم لموضوع أساسي في دليل الشراء. اختر رابطًا آخر أو عدّل الموضوع الأساسي نفسه.",
  "slug_taken:topic": "الرابط مستخدم لموضوع موجود بالفعل. اختر رابطًا آخر أو افتح الموضوع الموجود.",
  "slug_taken:deleted": "الرابط مستخدم لموضوع محذوف. استرجعه من قائمة «مواضيع محذوفة» أو اختر رابطًا آخر.",
};

const label = (field) => FIELD_LABELS[field] || field || "";

export function guideErrorMessage(code) {
  const raw = typeof code === "string" ? code.trim() : "";
  if (!raw) return "لم يتم التنفيذ. جرّب تاني.";
  if (SIMPLE[raw]) return SIMPLE[raw];
  const [kind, field] = raw.split(":");
  if (kind === "missing_field") return `الحقل «${label(field)}» مطلوب.`;
  if (kind === "field_too_long") return `الحقل «${label(field)}» أطول من المسموح.`;
  if (kind === "invalid_image") {
    return `رابط «${label(field)}» غير صالح: لازم يبدأ بـ https:// وينتهي بامتداد صورة.`;
  }
  if (kind === "invalid_guide_slug") return SIMPLE.invalid_slug;
  // كود غير معروف: منعرضهوش خام، بنقول إن الحفظ فشل ونطلب المحاولة.
  return `لم يتم الحفظ (${raw}). راجع الحقول وحاول تاني.`;
}

export { FIELD_LABELS };
