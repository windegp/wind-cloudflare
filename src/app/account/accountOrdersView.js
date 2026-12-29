// ============================================
// 🧾 عرض تبويب الطلبات — منطق عرض فقط
// ============================================
//
// كل الدوال هنا نقية: بتاخد صفّ الطلب اللي جه من السيرفر وبترجّع قيم للعرض.
// مفيش قراءة، ومفيش كتابة، ومفيش أرقام مخترعة: أي حقل ناقص في الطلب يظهر
// غايبًا أو يُحذف سطره، وما بيتحولش لصفر.
//
// قواعد ثابتة من المالك:
//   • الطلب المعتّم (تاريخه قبل إنشاء الحساب، أو الملكية غير مثبتة) يظهر
//     بالتاريخ والإجمالي فقط: بلا رقم، وبلا حالة، وبلا منتجات.
//   • الإجمالي المخفي يظهر «—»، ولا يظهر أبدًا صفر.
//   • سطور المجموع الفرعي/الخصم/الشحن تُعرض فقط لو جمعت الإجمالي المعروض.

export const ORDER_STEPS = [
  { key: "placed", label: "تم الطلب", icon: "check" },
  { key: "preparing", label: "التجهيز", icon: "clock" },
  { key: "shipping", label: "الشحن", icon: "truck" },
  { key: "delivered", label: "التسليم", icon: "bag" },
];

// تسمية الحالة كما هي معتمدة في صفحة الحساب القديمة، بلا إضافة حالات جديدة.
const STATUS_LABELS = {
  delivered: "تم التسليم",
  fulfilled: "تم الشحن",
  shipped: "تم الشحن",
  prepared: "جاهز للشحن",
  paid: "مدفوع",
  pending: "بانتظار الدفع",
  pending_payment: "بانتظار الدفع",
  cancelled: "ملغي",
  returned: "مرتجع",
};

const PAYMENT_LABELS = {
  cod: "الدفع عند الاستلام",
  card: "بطاقة ائتمان",
  instapay: "إنستا باي",
};

// الحالة الوحيدة اللي بتفضل معتَّمة: جلسة رقم بتنظر طلبًا أقدم من الحساب
// (الرقم ممكن يكون اتعاد تدويره). النص بيقول الحقيقة بس، وما بيطلبش من
// العميل خطوة مش في إيده.
const MASKED_LABEL = "طلب قبل إنشاء الحساب";

/** شارة الحالة: نص رسمي + لون واحد من اثنين (منتظر/منتهي). */
export function statusView(order) {
  if (!order || order.masked) return { label: MASKED_LABEL, tone: "wait" };
  const key = String(order.status || "").toLowerCase();
  return {
    label: STATUS_LABELS[key] || "قيد التجهيز",
    tone: key === "delivered" ? "done" : "wait",
  };
}

/** عدد المراحل المكتملة من شريط المراحل الأربع (٠ إلى ٤). */
export function completedSteps(order) {
  if (!order || order.masked) return 0;
  const key = String(order.status || "").toLowerCase();
  if (key === "delivered") return 4;
  if (key === "fulfilled" || key === "shipped") return 3;
  if (key === "prepared") return 2;
  if (key === "cancelled" || key === "returned") return 0;
  return 1;
}

/** طريقة الدفع بنص رسمي، أو فراغ لو الطلب مخفي/معتّم أو الحقل غير موجود. */
export function paymentLabel(order) {
  if (!order || order.masked) return "";
  const raw = String(order.paymentMethod || "").trim().toLowerCase();
  return PAYMENT_LABELS[raw] || "";
}

/**
 * سطور الفاتورة قبل الإجمالي. الحارس: لا سطر إلا لو السطور جمعت الإجمالي
 * المعروض (بهامش قرش واحد)، وإلا يُعرض الإجمالي وحده وهو المرجع.
 */
export function invoiceLines(order) {
  if (!order || order.masked || order.amountHidden === true) return [];
  const subtotal = Number(order.subtotal) || 0;
  const shipping = Number(order.shipping) || 0;
  const discount = Number(order.discount) || 0;
  const total = Number(order.total) || 0;
  if (!(subtotal > 0 || shipping > 0 || discount > 0)) return [];
  if (Math.abs(subtotal + shipping - discount - total) > 0.01) return [];
  const lines = [];
  if (subtotal > 0) lines.push({ key: "subtotal", label: "المجموع الفرعي", amount: subtotal });
  if (discount > 0) {
    lines.push({
      key: "discount",
      label: order.discountLabel ? `الخصم — ${order.discountLabel}` : "الخصم",
      amount: -discount,
    });
  }
  if (shipping > 0) lines.push({ key: "shipping", label: "الشحن", amount: shipping });
  return lines;
}

/** عنوان الإجمالي: عند الاستلام لطلبات الدفع عند الاستلام، وإلا «الإجمالي». */
export function totalLabel(order) {
  return paymentLabel(order) === PAYMENT_LABELS.cod ? "الإجمالي عند الاستلام" : "الإجمالي";
}

/** سطر وصف المنتج داخل الطلب: المقاس/اللون إن وُجدا، والكمية دائمًا. */
export function itemMeta(item) {
  const parts = [];
  const size = String(item?.size || "").trim();
  const color = String(item?.color || "").trim();
  if (size) parts.push(`المقاس ${size}`);
  if (color) parts.push(color);
  const quantity = Number(item?.quantity);
  if (Number.isFinite(quantity) && quantity > 0) parts.push(`الكمية ${quantity}`);
  return parts.join(" · ");
}

/** إجمالي السطر = سعر الوحدة × الكمية. غير صالح ⇒ null (يُعرض «—»). */
export function lineTotal(item) {
  const price = Number(item?.price);
  const quantity = Number(item?.quantity);
  if (!Number.isFinite(price) || !Number.isFinite(quantity) || quantity < 1) return null;
  return price * quantity;
}

/**
 * سطور السلة اللازمة لإعادة الطلب: نفس معرّف المنتج اللي حفظه الطلب.
 * السطر اللي معرّفه غير موجود لا يُخمَّن — يُستبعد، ولو استُبعد كل شيء
 * ما يظهرش زر «إعادة الطلب» أصلًا.
 */
export function reorderLines(order) {
  if (!order || order.masked) return [];
  const items = Array.isArray(order.items) ? order.items : [];
  return items.flatMap((item) => {
    const id = String(item?.productId || item?.id || "").trim();
    const title = String(item?.title || "").trim();
    const quantity = Number(item?.quantity);
    if (!id || !title || !Number.isFinite(quantity) || quantity < 1) return [];
    return [{
      id,
      title,
      price: Number(item?.price) || 0,
      image: String(item?.image || ""),
      selectedSize: String(item?.size || ""),
      selectedColor: String(item?.color || ""),
      qty: quantity,
    }];
  });
}

/** رابط تتبع الطلب: صفحة الموقع نفسها، وبرقم الطلب فقط (بلا هاتف في الرابط). */
export function trackingHref(order) {
  if (!order || order.masked || !order.orderNumber) return "";
  return `/track-order?order=${encodeURIComponent(String(order.orderNumber))}`;
}

/** كل الطلبات المعروضة: المرتّبة ثم المرتبطة، بلا تكرار. */
export function visibleOrders(orders = [], linkedOrders = []) {
  const seen = new Set();
  const out = [];
  for (const order of [...orders, ...linkedOrders]) {
    const id = String(order?.id || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(order);
  }
  return out;
}
