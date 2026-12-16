// حساب مسار التصويبة على السيرفر: نفس أرقام منطق الرسم في
// SubscriberGamePopup حرفياً (الجاذبية 0.42، المساعدة قرب الحلقة،
// وشرط الإحراز عند عبور مستوى الحلقة). المتصفح يرسل موضع إطلاق الكرة
// فقط، والسيرفر يعيد حساب المسار ويقرر سلة أو لا — فالنتيجة المحفوظة
// تأتي من السيرفر لا من رقم يرسله المتصفح.
//
// ⚠️ أي تغيير في أرقام اللعبة في النافذة لازم يتغيّر هنا معاه، وإلا
// اختلفت النتيجة المعروضة عن النتيجة المحفوظة.

export const GAME_HOME = { x: 136, y: 330 };
export const GAME_HOOP = { x: 136, y: 118, r: 46 };

// حدود موضع الكرة أثناء السحب (نفس clamp اللي في النافذة).
export const SHOT_BOUNDS = { minX: 24, maxX: 248, minY: 150, maxY: 376 };

// أقصى عدد خطوات للمحاكاة قبل الحكم بالإخفاق (الكرة بتخرج من الشاشة
// عادةً في أقل من ٦٠ خطوة).
export const SHOT_MAX_STEPS = 600;

const GRAVITY = 0.42;
const ASSIST_RANGE_Y = 44;
const ASSIST_RANGE_X = 56;
const ASSIST_STRENGTH = 0.02;
const HIT_HALF_WIDTH = GAME_HOOP.r + 6;
const FLOOR_Y = 424;
const LEFT_X = -45;
const RIGHT_X = 317;

/** سرعة الإطلاق من موضع الكرة (نفس launchVel في النافذة). */
export function launchVelocity(x, y) {
  return {
    vx: (x - GAME_HOME.x) * 0.055,
    vy: -(6 + (GAME_HOME.y - y) * 0.075),
  };
}

/**
 * هل التصويبة اللي انطلقت من (x, y) دخلت السلة؟
 * خطوة بخطوة بنفس ترتيب حلقة الرسم: جاذبية، ثم مساعدة قرب الحلقة،
 * ثم حركة، ثم اختبار عبور مستوى الحلقة.
 */
export function simulateShot({ x, y }) {
  const from = { x: Number(x), y: Number(y) };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y)) return { hit: false, steps: 0 };
  const v = launchVelocity(from.x, from.y);
  let bx = from.x;
  let by = from.y;
  let vx = v.vx;
  let vy = v.vy;

  for (let step = 0; step < SHOT_MAX_STEPS; step++) {
    const py = by;
    vy += GRAVITY;
    if (
      vy > 0 &&
      by > GAME_HOOP.y - ASSIST_RANGE_Y &&
      by < GAME_HOOP.y &&
      Math.abs(bx - GAME_HOOP.x) < ASSIST_RANGE_X
    ) {
      vx += (GAME_HOOP.x - bx) * ASSIST_STRENGTH;
    }
    bx += vx;
    by += vy;
    if (py < GAME_HOOP.y && by >= GAME_HOOP.y && vy > 0 && Math.abs(bx - GAME_HOOP.x) < HIT_HALF_WIDTH) {
      return { hit: true, steps: step + 1 };
    }
    if (by > FLOOR_Y || bx < LEFT_X || bx > RIGHT_X) {
      return { hit: false, steps: step + 1 };
    }
  }
  return { hit: false, steps: SHOT_MAX_STEPS };
}

/** هل الموضع داخل حدود السحب المسموح بها في النافذة؟ */
export function isReleaseInBounds(x, y) {
  const nx = Number(x);
  const ny = Number(y);
  return (
    Number.isFinite(nx) &&
    Number.isFinite(ny) &&
    nx >= SHOT_BOUNDS.minX &&
    nx <= SHOT_BOUNDS.maxX &&
    ny >= SHOT_BOUNDS.minY &&
    ny <= SHOT_BOUNDS.maxY
  );
}
