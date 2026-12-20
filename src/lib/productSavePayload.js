// حماية حقول مستند المنتج عند الحفظ من صفحة الإدارة.
//
// المشكلة اللي الملف ده بيحلها:
// 1) صفحة المنتج كانت بتحفظ chargeTax/inventoryTracked/physicalProduct من
//    الافتراضي في الـstate مش من المستند، فأول حفظ لمنتج مخالف للافتراضي
//    كان بيصفّر الحقل (مثلاً منتج inventoryTracked=false كان بيرجع true).
// 2) تغيير الـhandle بينشئ مستند جديد على الـid الجديد بكتابة كاملة
//    (merge:false)، فأي حقل مش بتكتبه الصفحة (showInOrderEmail، حقول بوسطا،
//    redirectedTo… ) كان بيضيع من المستند الجديد.

/** الحقول التلاتة اللي الصفحة مش كانت بتقراها من المستند.
 *  الافتراضيات هي نفسها اللي كانت في الـstate (false/true/true)، لكن القيمة
 *  المخزّنة هي اللي بتغلب. */
export function loadProductFlags(data = {}) {
  return {
    chargeTax: data?.chargeTax === true,
    inventoryTracked: data?.inventoryTracked !== false,
    physicalProduct: data?.physicalProduct !== false,
  };
}

/** الحقول اللي مش من حق الصفحة تمسحها عند الترحيل لرابط جديد. */
const NEVER_CARRIED = new Set(["redirectedTo", "id"]);

/** مستند المنتج الجديد عند تغيير الـhandle: بنبدأ من المستند القديم (عشان أي
 *  حقل مش بتكتبه الصفحة يفضل زي ما هو)، وبعدين نطبّق اللي الصفحة كتبته.
 *  redirectedTo مستثنى عمداً: مستند المنتج النشط ما ينفعش يبقى عليه تحويل. */
export function buildHandleChangePayload(previousDoc = {}, finalProduct = {}) {
  const carried = {};
  for (const [key, value] of Object.entries(previousDoc || {})) {
    if (NEVER_CARRIED.has(key)) continue;
    carried[key] = value;
  }
  return { ...carried, ...finalProduct };
}
