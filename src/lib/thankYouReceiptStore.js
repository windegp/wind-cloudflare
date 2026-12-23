// الإيصال المؤكَّد يجب أن يعيش أطول من التاب.
//
// قبل هذا الملف كان الإيصال المؤكَّد يُحفظ في `sessionStorage` وحده، فيموت
// بإغلاق التاب (أو بفتح الرابط في تاب آخر)، فتعود صفحة الشكر بلا أي نسخة من
// الطلب وتدخل في حالة «تحقق» لا تملك وسيلة للخروج منها: التوكن الموقَّع كان
// الوحيد الذي يقرأ الحالة، وهو أيضًا كان في الذاكرة الميتة.
//
// الحل المعتمد في صفحات ما بعد الدفع: إيصال محفوظ مربوط برقم الطلب، يُقرأ
// محليًا بلا شبكة، ويُحدَّث بهدوء من السيرفر عند كل قراءة ناجحة. لا يعتمد
// عرض الطلب على وجود التوكن في الجلسة الحالية.

export const RECEIPT_KEY_PREFIX = "wind_receipt_v1:";
export const RECEIPT_INDEX_KEY = "wind_receipt_index_v1";
// آخر عشرة إيصالات تكفي لإعادة فتح أي طلب حديث، وتمنع نمو التخزين بلا حد.
export const MAX_STORED_RECEIPTS = 10;

export function receiptStorageKey(orderId) {
  return RECEIPT_KEY_PREFIX + String(orderId || "");
}

function parse(raw) {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch (_) {
    return null;
  }
}

function readIndex(storage) {
  try {
    const value = JSON.parse(storage.getItem(RECEIPT_INDEX_KEY) || "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string" && id) : [];
  } catch (_) {
    return [];
  }
}

/** يحفظ الإيصال تحت رقمه ويُبقيه في مقدمة الفهرس. الفشل صامت: العرض لا يتوقف عليه. */
export function saveConfirmedReceipt(storage, receipt) {
  const orderId = receipt?.orderId;
  if (!storage || typeof orderId !== "string" || !orderId) return false;
  try {
    storage.setItem(receiptStorageKey(orderId), JSON.stringify(receipt));
    const index = readIndex(storage);
    const next = [orderId, ...index.filter((id) => id !== orderId)].slice(0, MAX_STORED_RECEIPTS);
    storage.setItem(RECEIPT_INDEX_KEY, JSON.stringify(next));
    for (const id of index) {
      if (!next.includes(id)) storage.removeItem(receiptStorageKey(id));
    }
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * يقرأ إيصالًا محفوظًا: المطابق لرقم الطلب في الرابط، أو الأحدث المحفوظ لو
 * كان الرابط بلا رقم (كاشير قد يعيد بلا معاملات، أو العميل فتح الصفحة مباشرة).
 */
export function readConfirmedReceipt(storage, orderId) {
  if (!storage) return null;
  try {
    if (typeof orderId === "string" && orderId) {
      const direct = parse(storage.getItem(receiptStorageKey(orderId)));
      // رقم في الرابط لا يُستبدل بإيصال طلب آخر: إيصال خاطئ أسوأ من لا إيصال.
      return direct && direct.orderId === orderId ? direct : null;
    }
    for (const id of readIndex(storage)) {
      const item = parse(storage.getItem(receiptStorageKey(id)));
      if (item && typeof item.orderId === "string") return item;
    }
    return null;
  } catch (_) {
    return null;
  }
}
