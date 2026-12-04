// ============================================
// 💳 CHECKOUT PAY LINE — سطر طريقة الدفع فوق زر التأكيد
// ============================================
//
// العميل لازم يشوف طريقة الدفع اللي هيتحاسب بيها قبل ما يدوس الزر مباشرة.
// النصوص ثابتة ومعتمدة، والسطر للعرض بس: مفيش أي تأثير على الدفع أو الطلب.

export const PAY_LINE_LABEL = "طريقة الدفع";

export const PAY_LINE_VALUES = {
  cod: "عند الاستلام",
  card: "بطاقة ائتمانية",
  instapay: "انستا باي",
};

// null لو الطريقة مش معروفة (مفيش سطر بدل سطر غلط).
export function getPayLine(method) {
  const value = PAY_LINE_VALUES[method];
  if (!value) return null;
  return { label: PAY_LINE_LABEL, value, text: `${PAY_LINE_LABEL}: ${value}` };
}

export const GOVERNORATE_SHIPPING_PROMPT = "اختر المحافظة لحساب الشحن";
