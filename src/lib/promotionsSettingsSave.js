// منطق حفظ إعدادات العروض في صفحة الأدمن — دوال نقية عشان تتختبر من غير متصفح.
//
// الفكرة: الصفحة بتبني القيم اللي هتتكتب في مكان واحد، بتفكّكها لمسارات
// dotted لـupdateDoc، وبعد الحفظ بتقرأ المستند تاني وتقارن اللي رجع باللي
// اتبعت. لو مش مطابق، الفشل بيظهر للموظف بدل ما يعدّي كنجاح.

import { normalizeRecommendationHandles } from "@/lib/orderEmailRecommendations";

const PROMOTIONS = "promotions";

// ── 1) تحقق قبل الحفظ: بيرجّع الحقل اللي منع الحفظ باسمه ─────────────────────
export function validatePromotionsSettings(state = {}) {
  const shippingCost = Number(state.shippingCost);
  const freeShippingThreshold = Number(state.freeShippingThreshold);
  if (!(shippingCost >= 0)) {
    return {
      ok: false, field: "shippingCost", label: "تكلفة الشحن",
      message: "تكلفة الشحن لا يمكن أن تكون سالبة",
    };
  }
  if (!(freeShippingThreshold >= 0)) {
    return {
      ok: false, field: "freeShippingThreshold", label: "الحد الأدنى للشحن المجاني",
      message: "الحد الأدنى للشحن المجاني لا يمكن أن يكون سالباً",
    };
  }
  if (state.firstOrderEnabled) {
    const percent = Number(state.firstOrderDiscount);
    if (!(percent > 0) || percent > 100) {
      return {
        ok: false, field: "firstOrderDiscount", label: "نسبة خصم الطلب الأول",
        message: "نسبة خصم الطلب الأول يجب أن تكون بين 1% و100%",
      };
    }
  }
  if (state.gameEnabled) {
    const percent = Number(state.gamePercent);
    const missPercent = Number(state.gameMissPercent);
    if (!(percent > 0) || percent > 100) {
      return {
        ok: false, field: "gamePercent", label: "نسبة خصم اللعبة",
        message: "نسبة خصم اللعبة يجب أن تكون بين 1% و100%",
      };
    }
    if (!(missPercent >= 0) || missPercent > percent) {
      return {
        ok: false, field: "gameMissPercent", label: "نسبة عدم الإحراز",
        message: "نسبة عدم الإحراز يجب ألا تتجاوز نسبة خصم اللعبة",
      };
    }
  }
  if (state.subEnabled) {
    const value = Number(state.subValue);
    if (!(value > 0) || (state.subType === "percent" && value > 100)) {
      return {
        ok: false, field: "subValue", label: "قيمة خصم المشتركين",
        message: "قيمة خصم المشتركين غير صحيحة (النسبة بين 1% و100%)",
      };
    }
    if (!String(state.subName ?? "").trim()) {
      return {
        ok: false, field: "subName", label: "اسم خصم المشتركين",
        message: "اكتب اسم خصم المشتركين",
      };
    }
  }
  return { ok: true };
}

// ── 2) القيم اللي بتتكتب، بشكلها المتداخل (نفس شكل المستند) ──────────────────
export function buildPromotionsSettings(state = {}) {
  return {
    shippingCost: Number(state.shippingCost),
    freeShippingThreshold: Number(state.freeShippingThreshold),
    firstOrderEnabled: Boolean(state.firstOrderEnabled),
    firstOrderDiscount: Number(state.firstOrderDiscount),
    nextOrderEmail: {
      enabled: Boolean(state.nextOrderEnabled),
      percent: Number(state.nextOrderPercent) || 0,
    },
    subscriberDiscount: {
      enabled: Boolean(state.subEnabled),
      name: String(state.subName ?? "").trim().slice(0, 60),
      type: state.subType === "fixed" ? "fixed" : "percent",
      value: Number(state.subValue) || 0,
      firstOrderOnly: Boolean(state.subFirstOnly),
    },
    subscriberGame: {
      enabled: Boolean(state.gameEnabled),
      percent: Math.max(0, Math.min(100, Number(state.gamePercent) || 0)),
      missPercent: Math.max(0, Math.min(100, Number(state.gameMissPercent) || 0)),
      firstOrderOnly: Boolean(state.gameFirstOnly),
    },
    newsletterTitle: String(state.nlTitle ?? "").trim().slice(0, 80),
    newsletterSubtitle: String(state.nlSubtitle ?? "").trim().slice(0, 80),
    // السلوت العام لمنتجات «قد يعجبك أيضاً» في إيميل تأكيد الطلب (حد أقصى 6).
    orderEmailRecommendations: {
      productIds: normalizeRecommendationHandles(state.emailRecommendationHandles),
      topUp: state.emailRecommendationTopUp !== false,
    },
  };
}

// ── 3) تفكيك متداخل → مسارات dotted لـupdateDoc (مصدر واحد للكتابة والتحقق) ──
export function flattenSettingsPatch(value, prefix = "") {
  const out = {};
  for (const [key, inner] of Object.entries(value || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      Object.assign(out, flattenSettingsPatch(inner, path));
    } else {
      out[path] = inner;
    }
  }
  return out;
}

export function buildPromotionsSettingsPatch(state = {}) {
  return flattenSettingsPatch({ [PROMOTIONS]: buildPromotionsSettings(state) });
}

// ── 4) مقارنة اللي رجع من المستند باللي اتبعت ────────────────────────────────
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sameScalar(expected, actual) {
  if (typeof expected === "boolean" || typeof actual === "boolean") {
    return expected === actual;
  }
  const numeric = (v) =>
    typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
  if (numeric(expected) && numeric(actual)) return Number(expected) === Number(actual);
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  return String(expected) === String(actual);
}

/**
 * بيقارن القيم المتوقعة (متداخلة) باللي اتقرأ من المستند.
 * بيرجّع { ok, mismatches: [{ path, expected, actual }] } — path بشكل
 * "promotions.nextOrderEmail.enabled" عشان الرسالة تقول الحقل بالظبط.
 */
export function compareSavedSettings(expected, actual, path = "") {
  const mismatches = [];
  if (isPlainObject(expected)) {
    const actualObject = isPlainObject(actual) ? actual : null;
    for (const [key, inner] of Object.entries(expected)) {
      const childPath = path ? `${path}.${key}` : key;
      const childActual = actualObject ? actualObject[key] : undefined;
      mismatches.push(...compareSavedSettings(inner, childActual, childPath).mismatches);
    }
    return { ok: mismatches.length === 0, mismatches };
  }
  if (Array.isArray(expected)) {
    const same = Array.isArray(actual) && JSON.stringify(expected) === JSON.stringify(actual);
    if (!same) mismatches.push({ path, expected, actual });
    return { ok: mismatches.length === 0, mismatches };
  }
  if (!sameScalar(expected, actual)) mismatches.push({ path, expected, actual });
  return { ok: mismatches.length === 0, mismatches };
}

function showValue(value) {
  if (value === undefined) return "(غير موجود)";
  if (value === null) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** رسالة فشل واضحة: إيه المتوقع وإيه اللي رجع فعلًا، لحد 6 حقول. */
export function describeSettingsSaveFailure(mismatches = []) {
  const lines = mismatches.slice(0, 6).map(
    (m) => `• ${m.path} — المتوقع: ${showValue(m.expected)}، اللي رجع: ${showValue(m.actual)}`,
  );
  const extra = mismatches.length > 6 ? `\nو${mismatches.length - 6} حقل تاني مش مطابق.` : "";
  return `الإعدادات مااتحفظتش: القراءة بعد الحفظ مش مطابقة للقيم المرسلة.\n${lines.join("\n")}${extra}`;
}

/** رسالة الحفظ الممنوع بسبب تحقق — بتسمّي الحقل اللي منع الحفظ. */
export function describeBlockedSave(validation) {
  const label = validation?.label || validation?.field || "حقل غير معروف";
  return `الإعدادات مااتحفظتش — «${label}»: ${validation?.message || "قيمة غير صالحة"}`;
}
