"use client";

// أيقونة بحد أبيض (halo) حوالين رسمتها، وبتقبل شارة عدد تترسم فوقها.
// ترتيب الطبقات: الحد الأبيض (تحت) ثم الأيقونة ثم الشارة (فوق)، فالرقم
// دايمًا كامل الوضوح والأيقونة بتفضل باينة حواليه.
export default function IconHalo({ icon: Icon, size = 24, strokeWidth = 1.5, className = "", badge = null }) {
  return (
    <span className={`relative z-10 inline-flex ${className}`.trim()}>
      <Icon size={size} strokeWidth={5} className="absolute inset-0 text-white" aria-hidden="true" />
      <Icon size={size} strokeWidth={strokeWidth} className="relative" />
      {badge}
    </span>
  );
}
