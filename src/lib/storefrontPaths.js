// مسارات المتجر: مصدر واحد لترميز مقاطع الـURL ولسلاجات الكولكشنز الافتراضية.
//
// encodeURIComponent بتسيب علامات ترقيم محجوزة زي ' ! ( ) * من غير ترميز،
// وده كان بيخلي السايت ماب يطلع %27 والـcanonical يطلع ' لنفس الصفحة.
// الدالة دي بتشفّرهم كلهم، والاتنين (السايت ماب والـcanonical) بيستخدموها.
export function encodePathSegment(segment) {
  return encodeURIComponent(String(segment ?? "")).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

// كولكشنز افتراضية شغالة للعميلات لكن عليها noindex (صفحات مكررة رفيعة)،
// فمش بتنزل في السايت ماب.
export const NOINDEX_VIRTUAL_COLLECTIONS = new Set([
  "top-rated-all-time",
  "top-rated-weekly",
  "most-liked-all-time",
  "most-liked-weekly",
]);
