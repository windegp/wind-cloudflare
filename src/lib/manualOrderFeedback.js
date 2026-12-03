// ============================================
// 🧾 MANUAL ORDER FEEDBACK — تحذيرات نتيجة إنشاء الطلب اليدوي
// ============================================
//
// السيرفر بيرجّع مع الطلب حالة التسليم (إيميل الأدمن + إيميل العميل +
// الإشعار + العدّادات) وحالة حدث Meta. الطلب نفسه بيتم حتى لو أي واحد
// فيهم فشل، فالفورم لازم يقول للموظف إن حاجة ما اتبعتتش بدل ما يعرض
// نجاح أخضر ومحدش ياخد باله.
//
// الدالة هنا عرض بس: بتاخد رد السيرفر زي ما هو وبترجّع تحذيرات بالعربي.
// مفيش أي منطق أعمال جديد ومفيش أي تأثير على الطلب أو على Meta.

function deliveryWarning(delivery) {
  const failed = Number(delivery?.failed || 0);
  const attempted = Number(delivery?.attempted || 0);
  if (!(failed > 0)) return null;
  const of = attempted > 0 ? ` من ${attempted}` : "";
  return {
    code: "delivery_incomplete",
    message:
      String(failed) +
      of +
      " وظيفة تسليم ما اتبعتتش (إيميل أو إشعار). الطلب محفوظ، والوظايف هتتعاد تلقائيًا.",
  };
}

function metaWarning(meta) {
  if (!meta || meta.sent !== false) return null;
  // إعادة الإرسال بنفس مفتاح المحاولة مش فشل: الحدث اتبعت مع أول إنشاء.
  if (meta.reason === "replay") return null;
  if (meta.reason === "not_configured") {
    return {
      code: "meta_not_configured",
      message: "حدث Meta Purchase ما اتبعتش: FB_CONVERSIONS_TOKEN مش متظبط في السيرفر.",
    };
  }
  if (meta.reason === "invalid_order") {
    return {
      code: "meta_invalid_order",
      message: "حدث Meta Purchase ما اتبعتش: بيانات الطلب ناقصة.",
    };
  }
  return {
    code: "meta_failed",
    message: "حدث Meta Purchase ما اتبعتش (ميتا رفضت الحدث أو مش متاحة). الطلب نفسه سليم.",
  };
}

// بترجّع مصفوفة تحذيرات (ممكن تكون فاضية). كل تحذير { code, message }.
export function manualOrderWarnings(result) {
  if (!result || typeof result !== "object") return [];
  const warnings = [];
  const delivery = deliveryWarning(result.delivery);
  if (delivery) warnings.push(delivery);
  const meta = metaWarning(result.meta);
  if (meta) warnings.push(meta);
  return warnings;
}

// حالة زر الإنشاء: مقفول طول ما الطلب في السيرفر، ومقفول بعد إنشاء ناجح
// لحد ما البيانات تتغير — عشان مايتعملش طلب مكرر بنفس العميل ونفس السطور.
export function manualOrderButtonState({ submitting = false, result = null } = {}) {
  const created = Boolean(result);
  if (submitting) return { disabled: true, created, label: "جاري إنشاء الطلب…" };
  if (created) {
    return { disabled: true, created, label: "اتعمل الطلب — عدّل البيانات لو عايز طلب جديد" };
  }
  return { disabled: false, created: false, label: "إنشاء الطلب" };
}
