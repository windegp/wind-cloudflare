// تنسيقات صفحة الحساب — مشتركة بين الصفحة وصفّ الطلب القابل للفتح.
// لا منطق عمل هنا: عرض فقط.

export const AR_DATE = new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" });

export const STATUS_LABELS = {
  paid: "مدفوع",
  pending_payment: "بانتظار الدفع",
  pending: "قيد التنفيذ",
};

export function maskPhone(phone) {
  const digits = String(phone || "");
  if (digits.length < 4) return "";
  return `${"•".repeat(digits.length - 3)}${digits.slice(-3)}`;
}

// Intl.DateTimeFormat.format(new Date(NaN)) يرمي RangeError، وهذا يحوّل
// تاريخًا مشوّهًا إلى صفحة خطأ كاملة. القيمة غير الصالحة تُعرض فراغًا.
export function formatDate(ms) {
  return Number.isFinite(ms) ? AR_DATE.format(new Date(ms)) : "";
}

// المسافة بين الرقم والعملة غير قابلة للكسر (U+00A0): الرقم و«ج.م» وحدة واحدة،
// فلا تنزل العملة وحدها إلى سطر ثانٍ داخل صندوق ضيق.
export function formatMoney(value, currency) {
  const amount = Number(value || 0);
  const label = currency === "EGP" ? "ج.م" : String(currency || "");
  return `${amount.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00A0${label}`;
}
